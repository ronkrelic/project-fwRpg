/**
 * Stateless calendar interpretation of the injected core clock, never a second
 * time authority. Like combat and crafting this owns no gameplay ledger, has no
 * snapshot/restore, and stays OUT of savegame's sixteen-entry manifest.
 * The established policy is "clock not saved, offline time not counted";
 * savegame.js says "Real time spent off-line is NOT automatically elapsed gameplay."
 * A game wanting play-only time injects a clock it advances only while playing.
 * Offline advancement is likewise the clock owner's policy, not calendar work.
 *
 * Config is plain authored data: {msPerDay, hoursPerDay, minutesPerHour,
 * seasons:[{key,name,days}], phases:[{key,name,fromHour,toHour}]}.
 * All durations are whole safe milliseconds/days; hours and minutes are authored
 * counts, NOT assumed terrestrial units. Require whole milliseconds per minute
 * so exact boundaries and inverse conversion never depend on rounding policy.
 * Epoch is deliberately fixed: clock 0 = day 1, year 1, hour 0, minute 0.
 * Negative epochs are rejected here (core clocks themselves may support them).
 *
 * Phases are ordered around the day, with an arbitrary starting phase. Each
 * interval includes fromHour and excludes toHour: [fromHour,toHour). fromHour
 * is in [0,hoursPerDay); toHour is in [0,hoursPerDay]. A smaller end wraps once
 * across midnight. Equal endpoints are INVALID, not an implicit whole day;
 * author a sole full-day phase as 0..hoursPerDay instead. Adjacent endpoints
 * must join modulo hoursPerDay and total coverage must be exactly one day.
 *
 * Future seams ONLY: gathering's weather/time gates can query phases; shop hours
 * and NPC schedules can read this view. Day/season events require a game loop
 * polling or wrapping the clock: nothing self-ticks and this never emits events.
 * Year naming can be layered over the numeric year without changing time math.
 * Hand-editors: keep rules here interpretive; adding a cache/latch would make
 * identical reads depend on call order and split the clock's single authority.
 * @module systems/calendar
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Closed records catch misspellings before the constructor installs anything. */
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Calendar object required');
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError('Unknown calendar field: ' + key);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw new TypeError('Missing calendar field: ' + key);
}
/** Safe integer arithmetic is intentional; fractional raw milliseconds are not accepted. */
function count(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid calendar count');
  return value;
}
/** Copy FIRST: reject accessors/cycles without invoking author code or freezing its objects. */
function configuration(input) {
  const c = copyData(input);
  fields(c, ['msPerDay', 'hoursPerDay', 'minutesPerHour', 'seasons', 'phases']);
  count(c.msPerDay, 1); count(c.hoursPerDay, 1); count(c.minutesPerHour, 1);
  const minutes = count(c.hoursPerDay * c.minutesPerHour, 1);
  if (c.msPerDay % minutes !== 0) throw new RangeError('Calendar minutes must divide the day into whole milliseconds');
  let days = 0;
  for (const kind of ['seasons', 'phases']) {
    if (!Array.isArray(c[kind]) || !c[kind].length) throw new TypeError('Nonempty calendar ' + kind + ' required');
    const keys = new Set();
    for (const entry of c[kind]) {
      fields(entry, kind === 'seasons' ? ['key', 'name', 'days'] : ['key', 'name', 'fromHour', 'toHour']);
      assertKey(entry.key); assertKey(entry.name);
      if (keys.has(entry.key)) throw new Error('Duplicate calendar key: ' + entry.key);
      keys.add(entry.key);
      if (kind === 'seasons') days = count(days + count(entry.days, 1), 1);
      else {
        count(entry.fromHour); count(entry.toHour);
        if (entry.fromHour >= c.hoursPerDay || entry.toHour > c.hoursPerDay || entry.fromHour === entry.toHour) throw new RangeError('Invalid phase hours');
      }
    }
  }
  let coverage = 0;
  for (let i = 0; i < c.phases.length; i++) {
    const p = c.phases[i]; const next = c.phases[(i + 1) % c.phases.length];
    if (p.toHour % c.hoursPerDay !== next.fromHour) throw new RangeError('Phases must join in authored order');
    coverage += p.toHour > p.fromHour ? p.toHour - p.fromHour : c.hoursPerDay - p.fromHour + p.toHour;
  }
  if (coverage !== c.hoursPerDay) throw new RangeError('Phases must cover exactly one day');
  // Commit only fully preflighted, detached data. No registry or clock is touched.
  return freezeData(c);
}
/** Find one season using one-based day-of-year, preserving authored season order. */
function seasonAt(c, dayOfYear) {
  for (const season of c.seasons) {
    if (dayOfYear <= season.days) return { season: season.key, dayOfSeason: dayOfYear };
    dayOfYear -= season.days;
  }
}
/** Interpret validated data without sampling time or retaining a previous result. */
function viewAt(c, milliseconds) {
  count(milliseconds);
  const elapsedDays = Math.floor(milliseconds / c.msPerDay);
  const daysPerYear = c.seasons.reduce((sum, season) => sum + season.days, 0);
  const day = count(elapsedDays + 1, 1);
  const dayOfYear = elapsedDays % daysPerYear + 1;
  const withinDay = milliseconds % c.msPerDay;
  const msPerHour = c.msPerDay / c.hoursPerDay;
  const msPerMinute = msPerHour / c.minutesPerHour;
  const hour = Math.floor(withinDay / msPerHour);
  const minute = Math.floor((withinDay % msPerHour) / msPerMinute);
  // Integer-hour endpoints compare against the whole hour: sub-hour reads stay
  // inside the same interval, including at the final millisecond before an edge.
  const phase = c.phases.find(p => p.toHour > p.fromHour
    ? hour >= p.fromHour && hour < p.toHour
    : hour >= p.fromHour || hour < p.toHour).key;
  return freezeData({ day, hour, minute, season: seasonAt(c, dayOfYear).season,
    year: Math.floor(elapsedDays / daysPerYear) + 1, phase,
    dayOfSeason: seasonAt(c, dayOfYear).dayOfSeason, dayOfYear });
}

/**
 * Convert raw clock milliseconds without a clock service or persistent instance.
 * @param {number} milliseconds Nonnegative safe whole milliseconds.
 * @param {object} config Complete authored units/seasons/phases.
 * @returns {object} Frozen calendar view. @throws {Error} Invalid config/time.
 */
export function toCalendarTime(milliseconds, config) { return viewAt(configuration(config), milliseconds); }

/**
 * Inverse conversion uses absolute one-based day, not ambiguous season names.
 * Include millisecond (remainder WITHIN the minute) for lossless round trips;
 * views intentionally show only whole minutes, so callers supply that remainder.
 * @param {object} parts {day,hour,minute,millisecond}, all required whole counts.
 * @param {object} config Complete authored config. @returns {number} Clock milliseconds.
 * @throws {Error} Invalid parts/config or unsafe result; no normalization/wrapping.
 */
export function fromCalendarTime(parts, config) {
  const c = configuration(config); const p = copyData(parts);
  fields(p, ['day', 'hour', 'minute', 'millisecond']);
  count(p.day, 1); count(p.hour); count(p.minute); count(p.millisecond);
  const msPerHour = c.msPerDay / c.hoursPerDay;
  const msPerMinute = msPerHour / c.minutesPerHour;
  if (p.hour >= c.hoursPerDay || p.minute >= c.minutesPerHour || p.millisecond >= msPerMinute) throw new RangeError('Calendar parts out of range');
  return count((p.day - 1) * c.msPerDay + p.hour * msPerHour + p.minute * msPerMinute + p.millisecond);
}

/** Immutable authored rules only; no clock, current time or gameplay state is stored. */
export class Calendar {
  #config;
  /**
   * Atomically validate and isolate all author data before installing it.
   * @param {object} config Explicit units and full season/phase partitions.
   * @returns {Calendar} Independent interpretation. @throws {Error} Invalid config.
   */
  constructor(config) { const candidate = configuration(config); this.#config = candidate; }
  /**
   * Sample the supplied authority ONCE, just as conditions' lazy reads do.
   * Pure reads never advance/settle the clock or latch day/season transitions.
   * @param {object} clock Service exposing now(). @returns {object} Frozen view.
   * @throws {Error} Invalid clock or unsupported timestamp.
   */
  now(clock) {
    if (typeof clock?.now !== 'function') throw new TypeError('Calendar clock required');
    return viewAt(this.#config, clock.now());
  }
  /**
   * Query an authored phase, without guessing which names mean daytime.
   * @param {string} key Phase key. @param {object} clock Time authority.
   * @returns {boolean} Whether active. @throws {Error} Unknown key/bad time.
   */
  isPhase(key, clock) {
    assertKey(key);
    if (!this.#config.phases.some(p => p.key === key)) throw new Error('Unknown calendar phase: ' + key);
    return this.now(clock).phase === key;
  }
  /**
   * Query the repeated year's season without a clock or absolute-year policy.
   * @param {number} dayOfYear One-based day within the year, never auto-wrapped.
   * @returns {string} Season key. @throws {Error} Invalid/out-of-year day.
   */
  seasonOfYear(dayOfYear) {
    count(dayOfYear, 1);
    if (dayOfYear > this.#config.seasons.reduce((sum, s) => sum + s.days, 0)) throw new RangeError('Day outside calendar year');
    return seasonAt(this.#config, dayOfYear).season;
  }
}
