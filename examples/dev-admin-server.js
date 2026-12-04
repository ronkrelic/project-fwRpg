/**
 * Local-only ServerHost and admin-panel teaching launcher (Node.js >=24).
 * Run from the repository root: node examples/dev-admin-server.js
 * PowerShell opt-in (never set by this file):
 *   $env:NODE_ENV="development"; $env:RPG_DEV_ADMIN="1"
 * Optional: $env:RPG_DEV_PORT="3743" changes the loopback API port.
 *
 * This tiny world mirrors server/tests/http.test.js, not a production game.
 * The ledger confines basenames to server/data: dev-admin.sqlite is disposable
 * local state, covered along with journals by the root .gitignore. Stop first,
 * then delete that database and its sidecars to reset this example. Existing
 * admins are never overwritten; tAdmin/admin is seeded only in an empty ledger.
 * Never enable these fixture flags in a real deployment. No live site, canon,
 * persisted deployment configuration or environment variable is changed here.
 * @module examples/dev-admin-server
 */

// Refuse before importing/opening writable services; the operator owns opt-in.
if (!['development', 'test'].includes(process.env.NODE_ENV) || process.env.RPG_DEV_ADMIN !== '1') {
  console.error('Dev-only launcher refused. In PowerShell run: $env:NODE_ENV="development"; $env:RPG_DEV_ADMIN="1"');
  process.exit(1);
}

// Reject malformed ports rather than silently listening elsewhere (or publicly).
const portText = process.env.RPG_DEV_PORT ?? '3742';
const port = Number(portText);
if (!/^\d+$/.test(portText) || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
  console.error('RPG_DEV_PORT must be an integer from 1 to 65535.');
  process.exit(1);
}

// Dynamic imports keep the refusal path free of server initialization.
const { openServer } = await import('../server/index.js');
const { openHttpServer } = await import('../server/http.js');
const { EventBus } = await import('../src/core/events.js');
const { ManualClock } = await import('../src/core/clock.js');
const { EntityRegistry } = await import('../src/systems/entities.js');
const { SaveGame } = await import('../src/systems/savegame.js');

/**
 * Compose the fixture's one population authority and its snapshot/restore seam.
 * Character mappings live inside entity kinds, so reconnects and process restarts
 * reuse the same identity instead of maintaining a second unsaved lookup table.
 * @returns {object} Synchronous world composition consumed by openHttpServer.
 */
function composition() {
  let entities;
  const events = new EventBus(), clock = new ManualClock();
  // Late binding lets the same manifest see fresh OR restored entities.
  const manifest = () => ({ saveOrder: ['entities'], restoreOrder: ['entities'],
    entries: [{ key: 'entities', snapshot: () => entities.snapshot(),
      restore: (state, context) => EntityRegistry.restore(state, { events: context.events }) }] });
  const savegame = new SaveGame({ events, manifest: manifest() });
  // This intentionally tiny policy is a fixture, not game or admin authority.
  const options = () => ({ events, clock, entities, savegame: new SaveGame({ events, manifest: manifest() }),
    validateWish: (wish, binding) => wish.operation === 'birth' && (!binding || wish.character === binding.character),
    applyWish: () => entities.spawn('visited'),
    snapshotRecords: () => entities.snapshot().records, view: () => true });
  return { savegame, services: {},
    fresh() { entities = new EntityRegistry({ events }); return options(); },
    compose(restored) { entities = restored.entities; return options(); },
    entityForCharacter(character) {
      const found = entities.snapshot().records.find(row => row.kind?.characterId === character.id);
      return found?.identity ?? entities.spawn({ characterId: character.id });
    }
  };
}

// Exact bare origins only. Serve docs/ over HTTP, not file:// (opaque Origin).
// Common local static-server ports are explicit; add another bare origin here
// when using a different docs server. Never broaden this list to a wildcard.
const allowedOrigins = ['https://ronkrelic.github.io'];
for (const host of ['127.0.0.1', 'localhost']) {
  for (const docsPort of ['', ':3000', ':3742', ':4173', ':5173', ':5500', ':8000', ':8080']) {
    allowedOrigins.push('http://' + host + docsPort);
  }
}

try {
  // openServer accepts a .sqlite basename, NOT a relative directory path.
  // openHttpServer owns this ledger on both startup failure and orderly close.
  const server = openServer('dev-admin.sqlite');
  const wire = await openHttpServer(server, { world: composition(), host: '127.0.0.1', port, allowedOrigins });

  /** Drain accepted work, save the world, close sockets and release SQLite once. */
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await wire.close(); console.log('Local dev server stopped.'); }
    catch (error) { console.error('Local dev shutdown failed:', error.message); process.exitCode = 1; }
  };
  // Keep the handler installed so repeated Ctrl+C cannot interrupt the save.
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Use the actual bound address; the panel wants no path or trailing slash.
  console.log('Server API origin: http://127.0.0.1:' + wire.address.port);
  console.log('Admin fixture: username tAdmin; public fixture password admin.');
  console.log('Existing admins are not reset. Stop and remove server/data/dev-admin.sqlite and sidecars for a fresh fixture.');
  console.log('DEV ONLY: never run with these flags on a real deployment. Ctrl+C shuts down cleanly.');
} catch (error) {
  console.error('Local dev startup failed:', error.message);
  process.exitCode = 1;
}
