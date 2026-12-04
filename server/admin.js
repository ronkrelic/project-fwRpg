/**
 * Separate admin population and interactive, first-launch-only bootstrap.
 * No registration capability escapes this module. Not a framework authority.
 * @module server/admin
 */
import { createInterface, emitKeypressEvents } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { createAccounts } from './accounts.js';
import { devAdminEnabled, seedTemporaryAdmin, authenticateTemporaryAdmin } from './dev-admin.js';

/** Read a secret without echo; always restore terminal mode on every exit. */
function password(input, output) {
  output.write('First admin password: ');
  emitKeypressEvents(input);
  const prior = input.isRaw;
  input.setRawMode(true); input.resume();
  return new Promise((resolve, reject) => {
    let text = '';
    const finish = (error) => {
      input.off('keypress', key); input.setRawMode(!!prior); input.pause(); output.write('\n');
      if (error) reject(error); else resolve(text);
      text = '';
    };
    const key = (str, k = {}) => {
      if (k.ctrl && k.name === 'c') return finish(new Error('Bootstrap cancelled'));
      if (k.name === 'return' || k.name === 'enter') return finish();
      if (k.name === 'backspace') text = [...text].slice(0, -1).join('');
      else if (str && !k.ctrl && !k.meta && !/[\x00-\x1f\x7f]/.test(str)) text += str;
      if (Buffer.byteLength(text) > 1024) finish(new Error('Bootstrap input too long'));
    };
    input.on('keypress', key);
  });
}
/** Protected operator console; injected terminal is trusted embedding/test IO. */
export const operatorTerminal = Object.freeze({
  get interactive() { return !!(stdin.isTTY && stdout.isTTY && stdin.setRawMode); },
  async credentials() {
    const rl = createInterface({ input: stdin, output: stdout });
    let username;
    try { username = await new Promise(resolve => rl.question('First admin username: ', resolve)); }
    finally { rl.close(); }
    return { username, password: await password(stdin, stdout) };
  }
});
/** Separate credentials; the immutable bootstrap marker is the only admin-minting power. */
export async function initializeAdmin(ledger, terminal = operatorTerminal, { env = process.env } = {}) {
  // Capture startup configuration, not mutable request data. Disabled by default.
  const dev = Object.freeze({ NODE_ENV: env.NODE_ENV, RPG_DEV_ADMIN: env.RPG_DEV_ADMIN });
  if (devAdminEnabled(dev)) await seedTemporaryAdmin(ledger, dev);
  /** Reuse scrypt without ever routing credentials through the player table. */
  function accounts(insert) {
    const adapter = { ...ledger,
      create: (_kind, _id, row) => insert(row),
      get: (_kind, id) => ledger.getAdmin(id),
      findAccount: name => ledger.findAdmin(name),
      transaction: fn => ledger.transaction(() => fn(adapter))
    };
    return createAccounts(adapter);
  }
  const bootstrap = accounts(row => ledger.createFirstAdmin(row));
  if (!ledger.hasAdmin()) {
    if (!terminal.interactive) return null;
    const credentials = await terminal.credentials();
    try { await bootstrap.register(credentials.username, credentials.password); }
    finally { credentials.password = ''; }
  }
  /** Only a public boolean, never the credential row, joins a session identity. */
  const identity = account => account && Object.freeze({ ...account,
    isFounder: ledger.getAdmin(account.id)?.singleton === 1 });
  return Object.freeze({
    authenticate: async (username, password) => identity(await authenticateTemporaryAdmin(ledger, username, password, dev) ?? await bootstrap.authenticate(username, password)),
    getById: id => identity(bootstrap.getById(id)),
    async register(username, password, founderId, authorize) {
      // Recheck authorization after scrypt, immediately before the atomic insert.
      return accounts(row => { authorize(); return ledger.createAdmin(row, founderId); }).register(username, password);
    }
  });
}
