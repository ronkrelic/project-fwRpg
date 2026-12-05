/**
 * Read-only authored-content storage seam. No gameplay SQL, ledger or saved state.
 * Callers ask by kind/id; SQL files are immutable genesis, not the living truth.
 * @module storage/canon
 */
import initSqlJs from '../../vendor/sqlite/sql-wasm.mjs';
import wasmBase64 from '../../vendor/sqlite/wasm-base64.mjs';
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Verify the framework-defined read contract without introducing an authority. */
export function assertCanon(canon) {
  if (!canon || ['get', 'has', 'ids', 'kinds'].some(key => typeof canon[key] !== 'function')) {
    throw new TypeError('Canon requires get(kind,id), has(kind,id), ids(kind), kinds()');
  }
  return canon;
}

/**
 * Load trusted, repository-authored SQLite sources into an isolated memory DB.
 * SQL is a build input, never player input or a save format. Failed loads close
 * their database; no partially loaded facade escapes. Source order is explicit.
 * @param {{name:string,sql:string}[]} sources Schema first, then domain inserts.
 * @returns {Promise<object>} Frozen get/has/ids/kinds/close facade; no SQL handle.
 * @throws {Error} Named source failure, malformed schema/data or missing content.
 */
export async function loadCanon(sources) {
  if (!Array.isArray(sources) || sources.length === 0) throw new TypeError('Canon SQL sources required');
  for (const source of sources) {
    if (!source || typeof source.name !== 'string' || !source.name || typeof source.sql !== 'string') {
      throw new TypeError('Canon SQL source requires name and sql strings');
    }
  }
  // WASM bytes ship with the repo. Neither Node nor browsers fetch an engine/CDN.
  const binary = Uint8Array.from(atob(wasmBase64), character => character.charCodeAt(0));
  const SQL = await initSqlJs({ wasmBinary: binary });
  const db = new SQL.Database();
  let closed = false;
  const rows = (sql, values = []) => {
    if (closed) throw new Error('Canon is closed');
    const statement = db.prepare(sql);
    try {
      statement.bind(values);
      const result = [];
      while (statement.step()) result.push(statement.getAsObject());
      return result;
    } finally { statement.free(); }
  };
  try {
    for (const source of sources) {
      try { db.run(source.sql); }
      catch (cause) { throw new Error('Canon SQL failed in ' + source.name + ': ' + cause.message, { cause }); }
    }
    // Validate every definition before exposure, including out-of-range JSON numbers.
    for (const row of rows('SELECT kind, id, data FROM canon_definition')) {
      assertKey(row.kind); assertKey(row.id);
      const value = copyData(JSON.parse(row.data));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Canon definition must be an object: ' + row.kind + '/' + row.id);
    }
    db.run('PRAGMA query_only = ON');
    if (rows('PRAGMA query_only')[0].query_only !== 1) throw new Error('Canon readonly mode failed');
  } catch (cause) {
    db.close(); closed = true;
    throw new Error('Cannot load canon: ' + cause.message, { cause });
  }
  return Object.freeze({
    /** Required content: never invent an empty definition for a missing ID. */
    get(kind, id) {
      assertKey(kind); assertKey(id);
      const result = rows('SELECT data FROM canon_definition WHERE kind = ? AND id = ?', [kind, id]);
      if (!result.length) throw new Error('Missing canon content: ' + kind + '/' + id);
      return freezeData(copyData(JSON.parse(result[0].data)));
    },
    /** Optional lookup without exception for a valid but absent identity. */
    has(kind, id) {
      assertKey(kind); assertKey(id);
      return rows('SELECT 1 FROM canon_definition WHERE kind = ? AND id = ?', [kind, id]).length !== 0;
    },
    /** Stable ordering is independent of INSERT order and of the host mode. */
    ids(kind) {
      assertKey(kind);
      return Object.freeze(rows('SELECT id FROM canon_definition WHERE kind = ? ORDER BY id', [kind]).map(row => row.id));
    },
    kinds() { return Object.freeze(rows('SELECT DISTINCT kind FROM canon_definition ORDER BY kind').map(row => row.kind)); },
    /** Composition-root lifecycle only; hosts never close a shared canon. */
    close() { if (!closed) { db.close(); closed = true; } }
  });
}

/**
 * Registry-shaped read view for existing systems. No registration, duplicate
 * content cache or SQL escapes. Existing systems retain their injected registries
 * for unit fixtures and custom validated game composition.
 */
export function canonRegistry(canon, kind) {
  assertCanon(canon); assertKey(kind);
  return Object.freeze({ get: id => canon.get(kind, id), has: id => canon.has(kind, id) });
}

/** Validate a detached generic definition; game vocabularies belong to consumers. */
export function canonData(data) {
 const value=copyData(data);
 if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError('Canon definition must be an object');
 return value;
}
/** Frozen per-load snapshot of PUBLIC rows. No revisions, write handles or SQL escape. */
export function canonFromRows(input) {
 if(!Array.isArray(input))throw new TypeError('Canon rows required');
 const rows=new Map();let closed=false;
 const ready=()=>{if(closed)throw Error('Canon is closed');};
 for(const row of input){assertKey(row.kind);assertKey(row.id);const key=JSON.stringify([row.kind,row.id]);if(rows.has(key))throw new TypeError('Duplicate canon identity');rows.set(key,{kind:row.kind,id:row.id,data:freezeData(canonData(row.data))});}
 const values=()=>{ready();return [...rows.values()];};
 return Object.freeze({
  get(kind,id){ready();assertKey(kind);assertKey(id);const row=rows.get(JSON.stringify([kind,id]));if(!row)throw Error('Missing canon content: '+kind+'/'+id);return row.data;},
  has(kind,id){ready();assertKey(kind);assertKey(id);return rows.has(JSON.stringify([kind,id]));},
  ids(kind){assertKey(kind);return Object.freeze(values().filter(r=>r.kind===kind).map(r=>r.id).sort());},
  kinds(){return Object.freeze([...new Set(values().map(r=>r.kind))].sort());},
  close(){closed=true;rows.clear();}
 });
}
