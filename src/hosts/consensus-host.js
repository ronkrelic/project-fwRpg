/**
 * Deterministic, transport-agnostic co-op. Every roster member processes inputs;
 * no leader can authorize a tick. Network callbacks only collect detached data.
 * tick() drives ALL protocol progress; there are no timers or platform imports.
 * Checkpoints below are disposable recovery material, never saved authorities.
 * @module hosts/consensus-host
 */
import { copyData, freezeData } from '../core/data.js';
import { canon as sharedCanon } from '../storage/default-canon.js';
import { copyWish } from './contract.js';
import { TickRunner, synchronous } from './tick-runner.js';

/** Collision-free fingerprint of JSON data (not a security signature).
 * Sorting object keys makes serialization independent of construction history.
 * Arrays retain their authored order. No lossy numeric hash can hide a desync.
 */
export function fingerprint(data) {
  const value = copyData(data);
  const encode = v => v === null || typeof v !== 'object' ? JSON.stringify(v)
    : Array.isArray(v) ? '[' + v.map(encode).join(',') + ']'
      : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}';
  return encode(value);
}
/** Validate before installing a membership. One survivor may finish a session;
 * initial sessions still require 2-4. IDs use code-unit sort, never locale order.
 */
function roster(ids, minimum = 1) {
  if (!Array.isArray(ids) || ids.length < minimum || ids.length > 4 ||
    ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length)
    throw new TypeError('Unique peer roster required');
  return [...ids].sort();
}

/** Same host face, plus explicit bindings, diagnostics and membership approval. */
export class ConsensusHost {
  /** Shared read-only authored canon; never saved, replicated or host-owned. */
  get canon() { return sharedCanon; }
  #id; #session; #roster; #limit; #restore; #world; #runner;
  #unavailable = new Set(); #future = new Map(); #links = new Map(); #subscriptions = new Set(); #inbox = new Map();
  #version = 0; #sequence = 0; #tick = 0; #phase = 'start'; #queue = [];
  #checkpoint = null; #batch = null; #candidate = null; #faults = {};
  #ties = 0; #busy = false; #reason = null; #desync = null;
  /**
   * options: {id, session, peers, maxDisagreements, restore, events, savegame,
   * clock, random, applyWish, hooks?, validateWish?, resume?}.
   * maxDisagreements is REQUIRED authored policy, not a hidden balance constant.
   * restore(save, {time, random}) MUST call public SaveGame.restore and return
   * fresh {events, savegame, clock, random, applyWish, hooks?, validateWish?}.
   * Rebuild every callback against those fresh authorities, as with ServerHost.
   * resume is an explicitly approved ticket from membership(), never wire input.
   */
  constructor(options) {
    const { id, session, peers, maxDisagreements, restore, resume } = options;
    this.#roster = roster(peers, resume ? 1 : 2);
    if (!this.#roster.includes(id) || typeof session !== 'string' || !session ||
      !Number.isSafeInteger(maxDisagreements) || maxDisagreements < 1 || typeof restore !== 'function')
      throw new TypeError('Identity, session, restore and authored disagreement threshold required');
    this.#id = id; this.#session = session; this.#limit = maxDisagreements; this.#restore = restore;
    this.#install(options);
    if (resume) {
      if (!Number.isSafeInteger(resume.version) || resume.version < 1) throw new TypeError('Invalid admission version');
      this.#version = resume.version - 1; this.#membership(resume);
    }
  }
  /** Install only a complete composed graph. Preserve ordinary event listeners. */
  #install(w) {
    if (typeof w?.events?.subscribe !== 'function' || typeof w?.savegame?.save !== 'function' ||
      typeof w?.random?.snapshot !== 'function' || typeof w?.random?.restore !== 'function' ||
      (w.validateWish != null && typeof w.validateWish !== 'function')) throw new TypeError('Complete world services required');
    const runner = new TickRunner(w);
    for (const s of this.#subscriptions) s.off();
    this.#world = w; this.#runner = runner;
    for (const s of this.#subscriptions) s.off = w.events.subscribe(s.topic, s.listener);
  }
  /** Trusted application binds an authenticated peer ID to send/onReceive.
   * Never take identity or a membership approval from a packet. Full mesh needed.
   * Binding may precede admission so a joining peer can receive its first round.
   * Returns an explicit detach; socket death itself cannot rewrite membership.
   */
  bind(id, transport) {
    this.#idle();
    if (id === this.#id || typeof id !== 'string' || !id || this.#links.has(id) ||
      typeof transport?.send !== 'function' || typeof transport?.onReceive !== 'function') throw new TypeError('Unique peer transport required');
    const off = transport.onReceive(message => this.#receive(id, message));
    this.#links.set(id, transport); this.#unavailable.delete(id);
    return () => { off(); this.#links.delete(id); };
  }
  /** Copy/freeze before any validator; queued submissions never apply effects. */
  submit(input) {
    if (this.#reason || (this.#busy && !this.#runner.busy)) throw new Error('ConsensusHost unavailable during operation or after end');
    const wish = copyWish(input), wasBusy = this.#busy;
    this.#busy = true;
    try {
      const accepted = this.#world.validateWish ? synchronous(this.#world.validateWish(wish)) : true;
      if (typeof accepted !== 'boolean') throw new TypeError('Wish validator must return boolean');
      if (accepted) this.#queue.push(wish);
      return Object.freeze({ accepted, operation: wish.operation });
    } finally { this.#busy = wasBusy; }
  }
  /** Ordinary bus subscription; fresh compositions rebind it, not old worlds. */
  subscribe(topic, listener) {
    const s = { topic, listener, off: this.#world.events.subscribe(topic, listener) };
    this.#subscriptions.add(s);
    return () => { s.off(); this.#subscriptions.delete(s); };
  }
  /** SaveGame alone defines durable output: no protocol envelope is persisted. */
  snapshot() {
    this.#idle(); this.#busy = true;
    try { return this.#world.savegame.save(); } finally { this.#busy = false; }
  }
  /** Detached diagnostic; a waiting receipt is not an executed tick. */
  status() {
    return freezeData(copyData({ phase: this.#phase, agreedTick: this.#tick, version: this.#version,
      peers: this.#roster, disconnected: [...this.#unavailable].sort(), ended: this.#reason, desync: this.#desync }));
  }
  #idle() { if (this.#busy || this.#runner.busy) throw new Error('ConsensusHost requires an idle boundary'); }
  #capture() {
    return freezeData(copyData({ save: this.#world.savegame.save(), time: this.#world.clock.now(), random: this.#world.random.snapshot() }));
  }
  #load(c) {
    this.#install(synchronous(this.#restore(copyData(c.save), { time: c.time, random: c.random })));
    if (fingerprint(this.#capture()) !== fingerprint(c)) throw new Error('Fresh composition did not reproduce checkpoint');
  }
  /** Network callbacks collect only bounded round positions. Old membership,
   * old rounds, unknown IDs and far-future messages cannot inject gameplay.
   * A duplicate with different contents is equivocation: stop loudly, not vote.
   */
  #receive(id, input) {
    const m = freezeData(copyData(input));
    if (m && m.session === this.#session && m.version === this.#version + 1 &&
      this.#links.has(id) && [0, 1].includes(m.sequence) && ['value', 'seen'].includes(m.kind)) {
      const key = fingerprint([id, m.sequence, m.kind]);
      if (this.#future.has(key) && fingerprint(this.#future.get(key)[1]) !== fingerprint(m)) this.#reason = 'Future membership equivocation: ' + id;
      else this.#future.set(key, [id, m]);
      return;
    }
    if (!m || this.#reason || !this.#roster.includes(id) || m.session !== this.#session || m.version !== this.#version ||
      !Number.isSafeInteger(m.sequence) || m.sequence < this.#sequence || m.sequence > this.#sequence + 1) return;
    if (!['value', 'seen'].includes(m.kind)) throw new TypeError('Unknown consensus message');
    const box = this.#box(m.sequence), lane = box[m.kind];
    if (lane.has(id) && fingerprint(lane.get(id)) !== fingerprint(m.data)) {
      this.#reason = 'Peer equivocation: ' + id; return;
    }
    lane.set(id, m.data);
  }
  #box(sequence) {
    if (!this.#inbox.has(sequence)) this.#inbox.set(sequence, { value: new Map(), seen: new Map() });
    return this.#inbox.get(sequence);
  }
  #broadcast(kind, data) {
    const m = freezeData(copyData({ session: this.#session, version: this.#version, sequence: this.#sequence, kind, data }));
    for (const id of this.#roster) if (id !== this.#id && !this.#unavailable.has(id)) {
      // A dead transport is a stall, not a world/protocol failure. Never resend
      // an uncertain send; the game must approve a new membership/version.
      try { this.#links.get(id)?.send(m); } catch { this.#unavailable.add(id); }
    }
  }
  /** Two all-to-all lanes: values, then exact observed vectors. Merely counting
   * votes is NOT confirmation. Every live peer must attest the SAME full vector;
   * an equivocating sender cannot cause honest peers to process different inputs.
   * A transport is reliable/ordered; loss stalls until the game reconfigures.
   */
  #exchange(value) {
    const box = this.#box(this.#sequence);
    if (!box.value.has(this.#id)) {
      box.value.set(this.#id, freezeData(copyData(value))); this.#broadcast('value', value);
    }
    if (!this.#roster.every(id => box.value.has(id))) return null;
    const vector = this.#roster.map(id => box.value.get(id)), signature = fingerprint(vector);
    if (!box.seen.has(this.#id)) { box.seen.set(this.#id, signature); this.#broadcast('seen', signature); }
    if (!this.#roster.every(id => box.seen.has(id))) return null;
    if (!this.#roster.every(id => box.seen.get(id) === signature)) {
      this.#reason = 'Peer observation disagreement; no unconfirmed tick authorized'; return null;
    }
    this.#inbox.delete(this.#sequence++);
    return vector;
  }
  /**
   * Explicit driver. Number = wishes provisionally executed; {waiting:true,...}
   * = NO execution. A later driven call confirms fingerprints before another
   * input round. Only status().agreedTick denotes committed progress. The game
   * chooses when to drive or approve a stalled peer's departure; no wall clock.
   */
  tick(milliseconds) {
    this.#idle();
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) throw new RangeError('Whole nonnegative tick delta required');
    if (this.#reason) return Object.freeze({ ended: this.#reason });
    this.#busy = true;
    try { return this.#drive(milliseconds); }
    catch (error) { this.#reason = 'Consensus operation failed: ' + error.message; throw error; }
    finally { this.#busy = false; }
  }
  #drive(milliseconds) {
    const wait = () => Object.freeze({ waiting: true, phase: this.#phase, tick: this.#tick });
    if (this.#phase === 'start') {
      const offers = this.#exchange({ peers: this.#roster, checkpoint: this.#capture(), threshold: this.#limit });
      if (!offers) return wait();
      if (offers.some(o => fingerprint(o.peers) !== fingerprint(this.#roster) || o.threshold !== this.#limit)) throw new Error('Session policy mismatch');
      // Every member contributed through SeededRandom.snapshot(), never ambient RNG.
      const seed = offers.reduce((n, o) => (n ^ o.checkpoint.random) >>> 0, 0);
      const initial = copyData(offers[0].checkpoint); initial.random = seed;
      this.#load(initial); this.#checkpoint = this.#capture(); this.#phase = 'ready';
      return wait();
    }
    if (this.#phase === 'ready') {
      const ready = this.#exchange({ checkpoint: this.#checkpoint, peers: this.#roster, threshold: this.#limit, tick: this.#tick, faults: this.#faults });
      if (!ready) return wait();
      if (ready.some(x => fingerprint(x) !== fingerprint(ready[0]))) throw new Error('Membership/start confirmation mismatch');
      this.#phase = 'input'; return wait();
    }
    if (this.#phase === 'input') {
      const own = this.#box(this.#sequence).value;
      // Seal once. Later submit() calls belong to the following tick, not this one.
      const local = own.has(this.#id) ? own.get(this.#id) : { milliseconds, wishes: this.#queue.splice(0) };
      const batches = this.#exchange(local);
      if (!batches) return wait();
      if (batches.some(b => b.milliseconds !== batches[0].milliseconds || !Array.isArray(b.wishes))) throw new Error('Tick delta/input mismatch');
      this.#batch = batches; return this.#execute();
    }
    const reports = this.#exchange(this.#candidate);
    if (!reports) return wait();
    if (reports.some(r => !r || typeof r.fingerprint !== 'string' || fingerprint(r.checkpoint) !== r.fingerprint)) throw new Error('Invalid state fingerprint report');
    const groups = new Map();
    reports.forEach((c, i) => { const key = fingerprint(c); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(i); });
    const majority = [...groups.values()].find(g => g.length > this.#roster.length / 2);
    if (groups.size > 1) {
      this.#desync = { tick: this.#tick + 1, groups: [...groups.values()].map(g => g.map(i => this.#roster[i])) };
      // Rewind EVERY graph to the last unanimously confirmed boundary first.
      this.#load(this.#checkpoint);
      if (!majority) {
        if (++this.#ties >= this.#limit) { this.#reason = 'Persistent disagreement with no majority; session ended, no winner'; return { ended: this.#reason }; }
        return this.#execute(); // Same canonical inputs, restored RNG and clock.
      }
      reports.forEach((c, i) => { if (!majority.includes(i)) this.#faults['@' + this.#roster[i]] = (this.#faults['@' + this.#roster[i]] || 0) + 1; });
      this.#load(reports[majority[0]].checkpoint);
    }
    this.#ties = 0; this.#checkpoint = reports[majority[0]].checkpoint; this.#tick++; this.#candidate = null; this.#batch = null;
    const survivors = this.#roster.filter(id => (this.#faults['@' + id] || 0) < this.#limit);
    if (survivors.length !== this.#roster.length) {
      if (!survivors.includes(this.#id)) { this.#reason = 'Dropped after authored disagreement threshold'; return { ended: this.#reason }; }
      this.#membership(this.membership(survivors));
    } else this.#phase = 'input';
    return wait();
  }
  /** Apply exactly once in sorted roster order, then fingerprint SaveGame output. */
  #execute() {
    for (const batch of this.#batch) for (const wish of batch.wishes) this.#runner.enqueue(copyWish(wish));
    const count = this.#runner.tick(this.#batch[0].milliseconds);
    const checkpoint = this.#capture();
    this.#candidate = freezeData({ fingerprint: fingerprint(checkpoint), checkpoint }); this.#phase = 'output';
    return count;
  }
  /**
   * Produce a detached admission/departure proposal from the LAST agreed tick.
   * Trusted game code must approve the SAME ticket locally at every survivor and
   * joining peer. Never auto-approve network membership proposals. A stalled,
   * unconfirmed tick is abandoned; the game resubmits any desired local wishes.
   */
  membership(peers) {
    if (!this.#checkpoint) throw new Error('No agreed starting checkpoint');
    return freezeData(copyData({ session: this.#session, version: this.#version + 1,
      peers: roster(peers), tick: this.#tick, checkpoint: this.#checkpoint, faults: this.#faults }));
  }
  /** Explicit local approval, followed by unanimous new-roster ready exchange. */
  reconfigure(ticket) { this.#idle(); this.#membership(ticket); }
  #membership(input) {
    const t = freezeData(copyData(input)), peers = roster(t.peers);
    if (!Number.isSafeInteger(t.tick) || t.tick < 0) throw new TypeError('Invalid membership tick');
    if (t.session !== this.#session || t.version !== this.#version + 1 || !peers.includes(this.#id) ||
      (this.#checkpoint && (t.tick !== this.#tick || fingerprint(t.checkpoint) !== fingerprint(this.#checkpoint)))) throw new Error('Stale or mismatched membership proposal');
    this.#load(t.checkpoint); this.#checkpoint = t.checkpoint; this.#roster = peers;
    this.#tick = t.tick; this.#faults = copyData(t.faults); this.#version = t.version;
    this.#sequence = 0; this.#inbox.clear(); this.#queue = []; this.#batch = null; this.#candidate = null; this.#phase = 'ready';
    const early = [...this.#future.values()]; this.#future.clear();
    for (const [id, message] of early) this.#receive(id, message);
  }
}
