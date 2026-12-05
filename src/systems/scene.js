/**
 * Render-description authority: appearance recipes and draw order ONLY.
 * All coordinates, vitals and decisions in pull() are fresh peer reads, never
 * saved here. No viewpoint, platform, renderer, clock or game content belongs here.
 * Primitive pieces reuse the creator's {id,geometry,args,position,color,scale,
 * rotation} vocabulary; their local offsets describe shape, not world position.
 * @module systems/scene
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
const picture = value => freezeData(copyData(value));
const order = (a,b) => a < b ? -1 : a > b ? 1 : 0;
/** Reject accidental world state in the owned enrollment envelope. */
function shape(value, keys) {
  if (!value || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) throw new TypeError('Invalid scene fields');
}
/** A renderer may interpret geometry names; the headless authority never does. */
function recipe(value) {
  const data = copyData(value);
  if (!data || !Array.isArray(data.pieces)) throw new TypeError('Scene recipe pieces required');
  const ids = new Set();
  for (const p of data.pieces) {
    shape(p, ['id','geometry','args','position','color','scale','rotation']);
    assertKey(p.id); assertKey(p.geometry); assertKey(p.color);
    if (ids.has(p.id)) throw new TypeError('Duplicate scene piece');
    ids.add(p.id);
    // Geometry constructor flags (e.g. an open-ended cylinder) are booleans in
    // the creator recipe. Shape vectors remain strictly three finite numbers.
    if (!Array.isArray(p.args) || !p.args.every(v=>typeof v === 'boolean' || Number.isFinite(v))) throw new TypeError('Invalid scene primitive arguments');
    for (const k of ['position','scale','rotation']) {
      if (!Array.isArray(p[k]) || !p[k].every(Number.isFinite) || p[k].length !== 3) throw new TypeError('Invalid scene primitive vector');
    }
  }
  return data;
}
/** Makers enroll appearances; population and simulation stay with their peers. */
export class SceneSystem {
  #s; #records = new Map();
  /** @param {object} services Required entities; optional movement,pools,combat,minds,behavior. */
  constructor(services = {}) {
    for (const [key, method] of Object.entries({entities:'lookup',movement:'lookup',pools:'read',combat:'lookup',minds:'snapshot',behavior:'snapshot'})) {
      if ((key === 'entities' || services[key] != null) && typeof services[key]?.[method] !== 'function') throw new TypeError('Scene service required: ' + key);
    }
    this.#s = {...services};
  }
  /** @param {string} identity Live entity. @param {object} options appearance, drawOrder?, poolKeys?. */
  register(identity, { appearance, drawOrder = 0, poolKeys = [] } = {}) {
    assertKey(identity);
    if (!this.#s.entities.lookup(identity) || this.#records.has(identity)) throw new Error('Scene entity missing or duplicate');
    if (!Number.isFinite(drawOrder) || !Array.isArray(poolKeys) || new Set(poolKeys).size !== poolKeys.length) throw new TypeError('Invalid scene enrollment');
    poolKeys.forEach(assertKey);
    if (poolKeys.length && !this.#s.pools) throw new TypeError('Scene pools service required');
    this.#records.set(identity, picture({identity,appearance:recipe(appearance),drawOrder,poolKeys}));
  }
  /** Replace shape without changing position, population or any other authority. */
  setAppearance(identity, appearance) {
    const r = this.#records.get(identity);
    if (!r) throw new Error('Unknown scene enrollment');
    this.#records.set(identity, picture({...r,appearance:recipe(appearance)}));
  }
  /** Release only the render enrollment. @returns {boolean} Whether one existed. */
  unregister(identity) { return this.#records.delete(identity); }
  /**
   * Pull a detached immutable live picture, sorted by draw order then identity.
   * Retired entities are omitted (never resurrected); missing movement is null.
   * PoolSystem.read owns maximum reconciliation, including its existing events.
   * Call at an idle simulation boundary, not halfway through a host tick.
   */
  pull() {
    const s = this.#s, cursors = s.minds?.snapshot().states ?? [], enrollment = s.behavior?.snapshot().records ?? [];
    return picture({entities:[...this.#records.values()].filter(r => s.entities.lookup(r.identity))
      .sort((a,b) => a.drawOrder-b.drawOrder || order(a.identity,b.identity)).map(r => {
        const mover = s.movement?.lookup(r.identity) ?? null;
        return {identity:r.identity,kind:s.entities.lookup(r.identity).kind,appearance:r.appearance,drawOrder:r.drawOrder,
          position:mover?.position ?? null, transit:mover?.transit ?? null,
          pools:Object.fromEntries(r.poolKeys.map(key => { const p=s.pools.read(r.identity,key); return [key,{...p,fraction:p.max > 0 ? p.current/p.max : 0}]; })),
          combat:s.combat?.lookup(r.identity) ?? null,
          behavior:enrollment.find(e => e.identity === r.identity) ?? null,
          mind:cursors.find(e => e[0] === r.identity)?.[1] ?? null};
      })});
  }
  /** Static save contains ONLY recipes, order and pool-key bindings, never peers. */
  snapshot() { return picture({records:[...this.#records.values()].filter(r=>this.#s.entities.lookup(r.identity)).sort((a,b)=>order(a.identity,b.identity))}); }
  /** Silent fresh construction; callers rebind restored peers before pulling. */
  static restore(state, services) {
    const data=copyData(state); shape(data,['records']);
    if (!Array.isArray(data.records)) throw new TypeError('Scene records required');
    const scene=new SceneSystem(services);
    for (const r of data.records) { shape(r,['identity','appearance','drawOrder','poolKeys']); scene.register(r.identity,r); }
    return scene;
  }
}
/**
 * Optional SaveGame seam, deliberately NOT DEFAULT_MANIFEST: looks are usually
 * re-derived. services.scene(restored) injects optional restored live peers.
 * Entities must restore first; the adapter never restores simulation itself.
 */
export function withScene(manifest, scene) {
  if (!(scene instanceof SceneSystem) || !manifest?.entries?.some(e=>e.key==='entities') || manifest.entries.some(e=>e.key==='scene')) throw new TypeError('Unique scene and entities required');
  return {entries:[...manifest.entries,{key:'scene',snapshot:()=>scene.snapshot(),restore:(state,c)=>{
    const options=typeof c.services.scene==='function'?c.services.scene(c.restored):c.services.scene;
    return SceneSystem.restore(state,{...options,entities:c.restored.entities});
  }}],saveOrder:[...manifest.saveOrder,'scene'],restoreOrder:[...manifest.restoreOrder,'scene']};
}
