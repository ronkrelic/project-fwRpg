/**
 * Separate admin population and interactive, first-launch-only bootstrap.
 * No registration capability escapes this module. Not a framework authority.
 * @module server/admin
 */
import { createInterface, emitKeypressEvents } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { createAccounts } from './accounts.js';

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
/** Open identity-only admin face; noninteractive first launch leaves it closed. */
export async function initializeAdmin(ledger, terminal = operatorTerminal) {
  let adapter;
  // Reuse scrypt/validation, but route EVERY account access to the admin table.
  adapter = { ...ledger,
    create: (_kind, _id, row) => ledger.createFirstAdmin(row),
    get: (_kind, id) => ledger.getAdmin(id),
    findAccount: name => ledger.findAdmin(name),
    transaction: fn => ledger.transaction(() => fn(adapter))
  };
  const accounts = createAccounts(adapter);
  if (!ledger.hasAdmin()) {
    if (!terminal.interactive) return null;
    const credentials = await terminal.credentials();
    try { await accounts.register(credentials.username, credentials.password); }
    finally { credentials.password = ''; }
  }
  return Object.freeze({ authenticate: accounts.authenticate, getById: accounts.getById });
}
