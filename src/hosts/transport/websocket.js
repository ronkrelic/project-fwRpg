/**
 * Node-only RFC 6455 transport. NEVER import this module from the browser game:
 * browsers use their native WebSocket. No gameplay authority lives here.
 * Built-ins only; no extensions, compression, TLS termination or subprotocols.
 * Entropy is confined to the Node client handshake/masks, injectable for tests;
 * pure codecs never read a clock, socket or random source.
 * @module hosts/transport/websocket
 */
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { EventEmitter } from 'node:events';

export const MAX_MESSAGE_SIZE = 1024 * 1024;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const utf8 = new TextDecoder('utf-8', { fatal: true });
const opcodes = new Set([0, 1, 2, 8, 9, 10]);

/** A peer fault, carrying the RFC close code rather than a process-level error. */
export class ProtocolError extends Error {
  constructor(message, code = 1002) { super(message); this.code = code; }
}
/** Validate an authored resource bound before any network work. */
function limit(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invalid byte limit');
  return n;
}
/** Only RFC wire codes, not local sentinels 1005/1006/1015, may be transmitted. */
export function validCloseCode(code) {
  return Number.isInteger(code) && ((code >= 1000 && code <= 1014 &&
    ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999));
}
/** Fatal UTF-8 decoding is mandatory for text messages AND close reasons. */
function text(bytes) {
  try { return utf8.decode(bytes); }
  catch { throw new ProtocolError('Invalid UTF-8', 1007); }
}
/** Decode/validate a close payload; an empty close has no status on the wire. */
export function decodeClose(payload) {
  if (!payload.length) return { code: 1005, reason: '' };
  if (payload.length === 1 || payload.length > 125) throw new ProtocolError('Invalid close length');
  const code = payload.readUInt16BE(0);
  if (!validCloseCode(code)) throw new ProtocolError('Invalid close code');
  return { code, reason: text(payload.subarray(2)) };
}
/** Encode a close without ever putting reserved local status codes on the wire. */
export function encodeClose(code = 1000, reason = '') {
  if (!validCloseCode(code) || typeof reason !== 'string') throw new ProtocolError('Invalid close');
  const bytes = Buffer.from(reason);
  if (bytes.length > 123) throw new ProtocolError('Close reason too long');
  const out = Buffer.alloc(2 + bytes.length);
  out.writeUInt16BE(code); bytes.copy(out, 2); return out;
}
/** Pure frame encoder. An explicit four-byte mask is required for client frames. */
export function encodeFrame(payload = Buffer.alloc(0), { opcode = 2, fin = true,
  mask = null, maxSize = MAX_MESSAGE_SIZE } = {}) {
  limit(maxSize);
  if (!opcodes.has(opcode) || typeof fin !== 'boolean') throw new ProtocolError('Invalid frame flags');
  payload = Buffer.from(payload);
  if (payload.length > maxSize) throw new ProtocolError('Frame too large', 1009);
  if (opcode >= 8 && (!fin || payload.length > 125)) throw new ProtocolError('Invalid control frame');
  if (opcode === 8) decodeClose(payload);
  if (mask !== null && (!Buffer.isBuffer(mask) || mask.length !== 4)) throw new ProtocolError('Mask must be four bytes');
  const n = payload.length, extra = n < 126 ? 0 : n <= 65535 ? 2 : 8;
  const out = Buffer.alloc(2 + extra + (mask ? 4 : 0) + n);
  out[0] = (fin ? 128 : 0) | opcode;
  out[1] = (mask ? 128 : 0) | (extra === 0 ? n : extra === 2 ? 126 : 127);
  if (extra === 2) out.writeUInt16BE(n, 2);
  if (extra === 8) out.writeBigUInt64BE(BigInt(n), 2);
  let at = 2 + extra;
  if (mask) { mask.copy(out, at); at += 4; }
  for (let i = 0; i < n; i++) out[at + i] = payload[i] ^ (mask ? mask[i % 4] : 0);
  return out;
}
/**
 * Pure incremental decoder. null means incomplete, never malformed. Returns the
 * consumed byte count, leaving subsequent frames to the caller. Lengths are
 * checked as BigInt BEFORE allocation/conversion, including the reserved high bit.
 */
export function decodeFrame(input, { masked = true, maxSize = MAX_MESSAGE_SIZE } = {}) {
  limit(maxSize);
  if (input.length < 2) return null;
  const fin = !!(input[0] & 128), opcode = input[0] & 15;
  if ((input[0] & 112) || !opcodes.has(opcode)) throw new ProtocolError('Reserved bits or opcode');
  if (!!(input[1] & 128) !== masked) throw new ProtocolError('Wrong mask direction');
  const form = input[1] & 127;
  if (opcode >= 8 && (!fin || form > 125)) throw new ProtocolError('Invalid control frame');
  let at = 2, n = BigInt(form);
  if (form === 126) {
    if (input.length < 4) return null;
    n = BigInt(input.readUInt16BE(2)); at = 4;
    if (n < 126n) throw new ProtocolError('Nonminimal length');
  } else if (form === 127) {
    if (input.length < 10) return null;
    n = input.readBigUInt64BE(2); at = 10;
    if (n & (1n << 63n)) throw new ProtocolError('Reserved length bit');
    if (n < 65536n) throw new ProtocolError('Nonminimal length');
  }
  if (n > BigInt(maxSize)) throw new ProtocolError('Frame too large', 1009);
  const length = Number(n), keyAt = at;
  if (masked) at += 4;
  if (input.length < at + length) return null;
  const payload = Buffer.alloc(length);
  for (let i = 0; i < length; i++) payload[i] = input[at + i] ^ (masked ? input[keyAt + i % 4] : 0);
  if (opcode === 8) decodeClose(payload);
  return { fin, opcode, payload, bytes: at + length };
}
/** Initial pure assembly state; keep a separate state for every connection. */
export function initialMessageState() { return { opcode: null, parts: [], size: 0 }; }
/**
 * Pure fragmentation reducer. Control frames can interrupt fragments but never
 * alter their state. UTF-8 is checked only when the complete message exists,
 * since a multibyte character can straddle arbitrary frame boundaries.
 */
export function assembleFrame(state, frame, maxSize = MAX_MESSAGE_SIZE) {
  limit(maxSize);
  const { opcode, fin, payload } = frame;
  if (!opcodes.has(opcode)) throw new ProtocolError('Invalid opcode');
  if (opcode >= 8) {
    if (!fin || payload.length > 125) throw new ProtocolError('Invalid control');
    if (opcode === 8) decodeClose(payload);
    return { state, control: frame, message: null };
  }
  if ((opcode === 0) !== (state.opcode !== null)) throw new ProtocolError('Invalid continuation order');
  const size = state.size + payload.length;
  if (size > maxSize) throw new ProtocolError('Message too large', 1009);
 * Node-only RFC 6455 transport. NEVER import this module from the browser game:
 * browsers use their native WebSocket. No gameplay authority lives here.
 * Built-ins only; no extensions, compression, TLS termination or subprotocols.
 * Entropy is confined to the Node client handshake/masks, injectable for tests;
 * pure codecs never read a clock, socket or random source.
 * @module hosts/transport/websocket
 */
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { EventEmitter } from 'node:events';

export const MAX_MESSAGE_SIZE = 1024 * 1024;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const utf8 = new TextDecoder('utf-8', { fatal: true });
const opcodes = new Set([0, 1, 2, 8, 9, 10]);

/** A peer fault, carrying the RFC close code rather than a process-level error. */
export class ProtocolError extends Error {
  constructor(message, code = 1002) { super(message); this.code = code; }
}
/** Validate an authored resource bound before any network work. */
function limit(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invalid byte limit');
  return n;
}
/** Only RFC wire codes, not local sentinels 1005/1006/1015, may be transmitted. */
export function validCloseCode(code) {
  return Number.isInteger(code) && ((code >= 1000 && code <= 1014 &&
    ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999));
}
/** Fatal UTF-8 decoding is mandatory for text messages AND close reasons. */
function text(bytes) {
  try { return utf8.decode(bytes); }
  catch { throw new ProtocolError('Invalid UTF-8', 1007); }
}
/** Decode/validate a close payload; an empty close has no status on the wire. */
export function decodeClose(payload) {
  if (!payload.length) return { code: 1005, reason: '' };
  if (payload.length === 1 || payload.length > 125) throw new ProtocolError('Invalid close length');
  const code = payload.readUInt16BE(0);
  if (!validCloseCode(code)) throw new ProtocolError('Invalid close code');
  return { code, reason: text(payload.subarray(2)) };
}
/** Encode a close without ever putting reserved local status codes on the wire. */
export function encodeClose(code = 1000, reason = '') {
  if (!validCloseCode(code) || typeof reason !== 'string') throw new ProtocolError('Invalid close');
  const bytes = Buffer.from(reason);
  if (bytes.length > 123) throw new ProtocolError('Close reason too long');
  const out = Buffer.alloc(2 + bytes.length);
  out.writeUInt16BE(code); bytes.copy(out, 2); return out;
}
/** Pure frame encoder. An explicit four-byte mask is required for client frames. */
export function encodeFrame(payload = Buffer.alloc(0), { opcode = 2, fin = true,
  mask = null, maxSize = MAX_MESSAGE_SIZE } = {}) {
  limit(maxSize);
  if (!opcodes.has(opcode) || typeof fin !== 'boolean') throw new ProtocolError('Invalid frame flags');
  payload = Buffer.from(payload);
  if (payload.length > maxSize) throw new ProtocolError('Frame too large', 1009);
  if (opcode >= 8 && (!fin || payload.length > 125)) throw new ProtocolError('Invalid control frame');
  if (opcode === 8) decodeClose(payload);
  if (mask !== null && (!Buffer.isBuffer(mask) || mask.length !== 4)) throw new ProtocolError('Mask must be four bytes');
  const n = payload.length, extra = n < 126 ? 0 : n <= 65535 ? 2 : 8;
  const out = Buffer.alloc(2 + extra + (mask ? 4 : 0) + n);
  out[0] = (fin ? 128 : 0) | opcode;
  out[1] = (mask ? 128 : 0) | (extra === 0 ? n : extra === 2 ? 126 : 127);
  if (extra === 2) out.writeUInt16BE(n, 2);
  if (extra === 8) out.writeBigUInt64BE(BigInt(n), 2);
  let at = 2 + extra;
  if (mask) { mask.copy(out, at); at += 4; }
  for (let i = 0; i < n; i++) out[at + i] = payload[i] ^ (mask ? mask[i % 4] : 0);
  return out;
}
/**
 * Pure incremental decoder. null means incomplete, never malformed. Returns the
 * consumed byte count, leaving subsequent frames to the caller. Lengths are
 * checked as BigInt BEFORE allocation/conversion, including the reserved high bit.
 */
export function decodeFrame(input, { masked = true, maxSize = MAX_MESSAGE_SIZE } = {}) {
  limit(maxSize);
  if (input.length < 2) return null;
  const fin = !!(input[0] & 128), opcode = input[0] & 15;
  if ((input[0] & 112) || !opcodes.has(opcode)) throw new ProtocolError('Reserved bits or opcode');
  if (!!(input[1] & 128) !== masked) throw new ProtocolError('Wrong mask direction');
  const form = input[1] & 127;
  if (opcode >= 8 && (!fin || form > 125)) throw new ProtocolError('Invalid control frame');
  let at = 2, n = BigInt(form);
  if (form === 126) {
    if (input.length < 4) return null;
    n = BigInt(input.readUInt16BE(2)); at = 4;
    if (n < 126n) throw new ProtocolError('Nonminimal length');
  } else if (form === 127) {
    if (input.length < 10) return null;
    n = input.readBigUInt64BE(2); at = 10;
    if (n & (1n << 63n)) throw new ProtocolError('Reserved length bit');
    if (n < 65536n) throw new ProtocolError('Nonminimal length');
  }
  if (n > BigInt(maxSize)) throw new ProtocolError('Frame too large', 1009);
  const length = Number(n), keyAt = at;
  if (masked) at += 4;
  if (input.length < at + length) return null;
  const payload = Buffer.alloc(length);
  for (let i = 0; i < length; i++) payload[i] = input[at + i] ^ (masked ? input[keyAt + i % 4] : 0);
  if (opcode === 8) decodeClose(payload);
  return { fin, opcode, payload, bytes: at + length };
}
/** Initial pure assembly state; keep a separate state for every connection. */
export function initialMessageState() { return { opcode: null, parts: [], size: 0 }; }
/**
 * Pure fragmentation reducer. Control frames can interrupt fragments but never
 * alter their state. UTF-8 is checked only when the complete message exists,
 * since a multibyte character can straddle arbitrary frame boundaries.
 */
export function assembleFrame(state, frame, maxSize = MAX_MESSAGE_SIZE) {
  limit(maxSize);
  const { opcode, fin, payload } = frame;
  if (!opcodes.has(opcode)) throw new ProtocolError('Invalid opcode');
  if (opcode >= 8) {
    if (!fin || payload.length > 125) throw new ProtocolError('Invalid control');
    if (opcode === 8) decodeClose(payload);
    return { state, control: frame, message: null };
  }
  if ((opcode === 0) !== (state.opcode !== null)) throw new ProtocolError('Invalid continuation order');
  const size = state.size + payload.length;
  if (size > maxSize) throw new ProtocolError('Message too large', 1009);
  const kind = opcode || state.opcode;
  const parts = [...state.parts, Buffer.from(payload)];
  if (!fin) return { state: { opcode: kind, parts, size }, message: null };
  const data = Buffer.concat(parts, size);
  return { state: initialMessageState(), message: kind === 1 ? text(data) : data };
}
/** RFC 6455 section 4.2.2 accept computation, with no socket side effects. */
export function websocketAccept(key) {
  return createHash('sha1').update(key + GUID).digest('base64');
}
/** Case-insensitive HTTP token list membership, not substring matching. */
function token(value, wanted) {
  return typeof value === 'string' && value.split(',').some(x => x.trim().toLowerCase() === wanted);
}
/** Return the response status and headers without writing anything. */
export function serverHandshake(req) {
  const h = req.headers || {};
  if (req.method !== 'GET' || !token(h.upgrade, 'websocket') || !token(h.connection, 'upgrade'))
    return { status: 400, reason: 'Bad Request', headers: {} };
  if (h['sec-websocket-version'] !== '13')
    return { status: 426, reason: 'Upgrade Required', headers: { 'Sec-WebSocket-Version': '13' } };
  const key = h['sec-websocket-key'];
  // Canonical base64 of exactly 16 bytes, not a permissive Buffer decode alone.
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      Buffer.from(key, 'base64').length !== 16 || Buffer.from(key, 'base64').toString('base64') !== key)
    return { status: 400, reason: 'Bad Request', headers: {} };
  return { status: 101, reason: 'Switching Protocols', headers: {
    Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Accept': websocketAccept(key) } };
}
/**
 * A connection owns all parser, close and backpressure state. Outbound bytes use
 * Node's ordered writable queue, bounded BEFORE each write; no second unbounded
 * application queue exists. send accepts/enqueues synchronously or throws.
 * Events: message, ping, pong, fault, close({code,reason,clean}). Never 'error',
 * which EventEmitter would throw without a listener. Callback faults are local.
 */
export class WebSocketConnection extends EventEmitter {
  #socket; #client; #entropy; #max; #queue; #buffer = Buffer.alloc(0);
  #state = initialMessageState(); #sent = false; #received = false;
  #timer = null; #ended = false; #peer = { code: 1006, reason: '' };
  constructor(socket, { client = false, entropy = randomBytes, maxSize = MAX_MESSAGE_SIZE,
    maxQueuedBytes = 4 * MAX_MESSAGE_SIZE, closeTimeout = 1000 } = {}) {
    super(); this.#socket = socket; this.#client = client; this.#entropy = entropy;
    this.#max = limit(maxSize); this.#queue = limit(maxQueuedBytes);
    if (!Number.isSafeInteger(closeTimeout) || closeTimeout < 1) throw new RangeError('Invalid close timeout');
    this.closeTimeout = closeTimeout;
    socket.on('data', bytes => this.feed(bytes));
    socket.on('error', error => { this.#notify('fault', error); socket.destroy(); });
    socket.on('end', () => socket.end());
    socket.on('close', () => {
      this.#ended = true; clearTimeout(this.#timer);
      this.#notify('close', { ...this.#peer, clean: this.#sent && this.#received });
      this.removeAllListeners();
    });
  }
  /** Listener exceptions never cross the socket event boundary. */
  #notify(name, value) {
    try { this.emit(name, value); }
    catch (error) { if (name !== 'fault') { try { this.emit('fault', error); } catch {} }
      this.#socket.destroy(); }
  }
  /** Subscribe to raw text/binary messages. Unsubscribe revokes this callback. */
  onReceive(callback) { this.on('message', callback); return () => this.off('message', callback); }
  /** Enqueue one frame, refusing backpressure overload instead of growing forever. */
  sendFrame(payload, options = {}) {
    if (this.#ended || this.#sent || this.#socket.destroyed) throw new Error('Connection closing');
    const frame = encodeFrame(payload, { ...options, mask: this.#client ? this.#entropy(4) : null, maxSize: this.#max });
    if (this.#socket.writableLength + frame.length > this.#queue) {
      this.#notify('fault', new ProtocolError('Outbound queue limit', 1009));
      this.#socket.destroy(); throw new ProtocolError('Outbound queue limit', 1009);
    }
    // write(false) still accepted the bytes. Never resend them on drain.
    return this.#socket.write(frame);
  }
  /** Send text or binary; JSON policy is an explicit adapter below. */
  send(value) {
    if (typeof value !== 'string' && !Buffer.isBuffer(value) && !(value instanceof Uint8Array))
      throw new TypeError('Expected text or binary');
    return this.sendFrame(Buffer.from(value), { opcode: typeof value === 'string' ? 1 : 2 });
  }
  /** Ping payloads are echoed exactly by the peer's automatic pong. */
  ping(payload = Buffer.alloc(0)) { return this.sendFrame(payload, { opcode: 9 }); }
  /** A bounded close deadline also covers a peer that never acknowledges. */
  #deadline() {
    if (!this.#timer) { this.#timer = setTimeout(() => this.#socket.destroy(), this.closeTimeout); this.#timer.unref(); }
  }
  /** Initiate a clean close, retaining the read half for the peer reply. */
  close(code = 1000, reason = '') {
    if (this.#sent || this.#ended) return;
    this.sendFrame(encodeClose(code, reason), { opcode: 8 }); this.#sent = true; this.#deadline();
    if (this.#received) this.#socket.end();
  }
  /** Abrupt local death, deliberately skipping a close handshake. */
  terminate() { this.#socket.destroy(); }
  /** Feed HTTP-upgrade head bytes as well as arbitrary TCP chunks. */
  feed(bytes) {
    if (this.#ended || this.#received) return;
    try {
      this.#buffer = Buffer.concat([this.#buffer, bytes]);
      while (this.#buffer.length) {
        const frame = decodeFrame(this.#buffer, { masked: !this.#client, maxSize: this.#max });
        if (!frame) break;
        this.#buffer = this.#buffer.subarray(frame.bytes);
        const result = assembleFrame(this.#state, frame, this.#max); this.#state = result.state;
        if (frame.opcode === 8) {
          this.#peer = decodeClose(frame.payload); this.#received = true;
          if (!this.#sent) { this.sendFrame(frame.payload, { opcode: 8 }); this.#sent = true; }
          this.#deadline(); this.#socket.end(); this.#buffer = Buffer.alloc(0); break;
        }
        if (this.#sent) continue;
        if (frame.opcode === 9) { this.sendFrame(frame.payload, { opcode: 10 }); this.#notify('ping', frame.payload); }
        else if (frame.opcode === 10) this.#notify('pong', frame.payload);
        else if (result.message !== null && result.message !== undefined) this.#notify('message', result.message);
      }
    } catch (error) {
      this.#notify('fault', error); this.#buffer = Buffer.alloc(0); this.#state = initialMessageState();
      try { this.close(error instanceof ProtocolError ? error.code : 1011, 'Transport failure'); this.#socket.end(); }
      catch { this.#socket.destroy(); }
    }
  }
}
/**
 * Attach to an existing http.Server. Application code owns HTTP routes, origin /
 * authorization policy (authorize), and listener lifetime. No global server.
 * The callback installs message handlers BEFORE any coalesced head is consumed.
 */
export function attachWebSocketServer(server, onConnection, options = {}) {
  const { authorize = () => true, ...connectionOptions } = options;
  const upgrade = (req, socket, head) => {
    // A raw rejected upgrade socket also needs its own error listener.
    socket.on('error', () => {});
    const reject = (status, reason, headers = {}) => socket.end(
      'HTTP/1.1 ' + status + ' ' + reason + '\r\nConnection: close\r\nContent-Length: 0\r\n' +
      Object.entries(headers).map(([k, v]) => k + ': ' + v + '\r\n').join('') + '\r\n');
    try {
      const answer = serverHandshake(req);
      if (answer.status !== 101) return reject(answer.status, answer.reason, answer.headers);
      if (authorize(req) !== true) return reject(403, 'Forbidden');
      socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
        Object.entries(answer.headers).map(([k, v]) => k + ': ' + v + '\r\n').join('') + '\r\n');
      const connection = new WebSocketConnection(socket, connectionOptions);
      try { onConnection(connection, req); if (head.length) connection.feed(head); }
      catch { connection.close(1011, 'Application failure'); }
    } catch { reject(400, 'Bad Request'); }
  };
  server.on('upgrade', upgrade);
  return () => server.off('upgrade', upgrade);
}
/**
 * Minimal Node ws:// client for tooling/tests, NOT a browser polyfill. A timeout
 * bounds the handshake; the response must prove the expected nonce and select no
 * unsolicited extensions/subprotocols. Cryptographic entropy is injectable;
 * production MUST retain randomBytes (RFC client nonce and masking requirement).
 */
export function connectWebSocket(address, { entropy = randomBytes, handshakeTimeout = 3000, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    if (url.protocol !== 'ws:' || url.username || url.password || url.hash) throw new TypeError('Expected plain ws:// URL');
    const nonce = entropy(16);
    if (!Buffer.isBuffer(nonce) || nonce.length !== 16) throw new TypeError('Invalid handshake entropy');
    const key = nonce.toString('base64');
    const req = request({ hostname: url.hostname, port: url.port || 80,
      path: url.pathname + url.search, method: 'GET', headers: { Upgrade: 'websocket',
        Connection: 'Upgrade', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } });
    const timer = setTimeout(() => req.destroy(new Error('WebSocket handshake timeout')), limit(handshakeTimeout));
    const fail = error => { clearTimeout(timer); reject(error); };
    req.on('error', fail);
    req.on('response', res => { res.resume(); fail(new Error('WebSocket HTTP rejection: ' + res.statusCode)); });
    req.on('upgrade', (res, socket, head) => {
      clearTimeout(timer);
      if (res.statusCode !== 101 || !token(res.headers.upgrade, 'websocket') ||
          !token(res.headers.connection, 'upgrade') || res.headers['sec-websocket-accept'] !== websocketAccept(key) ||
          res.headers['sec-websocket-extensions'] || res.headers['sec-websocket-protocol']) {
        socket.destroy(); reject(new ProtocolError('Invalid server handshake')); return;
      }
      try {
        const connection = new WebSocketConnection(socket, { ...options, client: true, entropy });
        resolve(connection);
        // Promise continuations get to install their receive callback first.
        if (head.length) queueMicrotask(() => connection.feed(head));
      } catch (error) { socket.destroy(); reject(error); }
    });
    req.end();
  });
}
/** Explicit JSON adapter for the existing send/onReceive seam; no logic changes. */
export function jsonTransport(connection) {
  return Object.freeze({
    send(message) { connection.send(JSON.stringify(message)); },
    onReceive(callback) {
      return connection.onReceive(value => {
        if (typeof value !== 'string') throw new ProtocolError('JSON requires text', 1003);
        callback(JSON.parse(value));
      });
    }
  });
}
  
