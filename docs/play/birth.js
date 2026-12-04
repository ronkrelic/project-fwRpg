/**
 * Maker lesson: public canon owns every choice and every additive birth value.
 * This is plain metadata, not a new framework STAT authority or gameplay effect.
 * Edit SQL rows, not this module, to add/remove/rename choices. Missing required
 * cells fail closed; extra cells for removed stats are deliberately ignored.
 * @module play/birth
 */
const integer = value => Number.isSafeInteger(value);
const invalid = () => new Error('Canon birth tables are missing or invalid. Character creation is unavailable.');
/** Read a fresh detached menu model from the load's read-only SQL canon facade. */
export function birthOptions(canon) {
  try {
    const read = kind => canon.ids(kind).map(id => {
      const row = canon.get(kind, id);
      if (typeof row.label !== 'string' || !row.label.trim()) throw invalid();
      return { ...row, id };
    });
    const stats = read('birth-stat'), races = read('birth-race'), classes = read('birth-class');
    if (![stats, races, classes].every(rows => rows.length)) throw invalid();
    for (const stat of stats) if (!integer(stat.base)) throw invalid();
    for (const row of [...races, ...classes]) {
      if (!row.adjustments || Array.isArray(row.adjustments)) throw invalid();
      for (const stat of stats) if (!Object.hasOwn(row.adjustments, stat.id) || !integer(row.adjustments[stat.id])) throw invalid();
    }
    return { stats, races, classes };
  } catch { throw invalid(); }
}
/** Each displayed term is explicit. There are no rolls, points or hidden formulas. */
export function birthComposition(canon, raceId, classId) {
  const options = birthOptions(canon);
  const race = options.races.find(row => row.id === raceId), job = options.classes.find(row => row.id === classId);
  if (!race || !job) throw new Error('Choose a race and class from the current canon.');
  return options.stats.map(stat => {
    const raceAdjustment = race.adjustments[stat.id], classAdjustment = job.adjustments[stat.id];
    const total = stat.base + raceAdjustment + classAdjustment;
    if (!integer(total)) throw invalid();
    return { id: stat.id, label: stat.label, base: stat.base, raceAdjustment, classAdjustment, total };
  });
}
/** Plain JSON snapshot: future canon edits must not silently rewrite old births. */
export function birthStats(canon, race, job) {
  return Object.freeze(Object.fromEntries(birthComposition(canon, race, job).map(row => [row.id, row.total])));
}
