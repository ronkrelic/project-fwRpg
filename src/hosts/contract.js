/**
 * The game's only host face. LocalHost (solo), ConsensusHost (P2P co-op)
 * and ServerHost (online) share this boundary; the game submits data,
 * never a network call. Hosts are NOT systems or saved authorities.
 *
 * submit(wish) -> {accepted, operation}: copy a plain JSON record with a nonempty
 * operation string; an optional authored synchronous validator may refuse it.
 * Accepted wishes enter FIFO order; submission does not apply gameplay effects.
 * subscribe(topic, listener) -> unsubscribe: ordinary system EventBus lane.
 * tick(milliseconds) -> number: explicitly drain the starting queue, advance the
 * injected clock, then call game-authored hooks in order. Returns applied count.
 * snapshot() -> plain save: delegate to SaveGame.save BETWEEN operations.
 *
 * Local calls are synchronous. ConsensusHost preserves the data face but returns
 * {waiting:true,...} without execution when peer confirmation is missing (or an
 * ended reason). Its numeric result is provisional execution; status().agreedTick
 * denotes all-peer confirmation before the next batch. Wire scheduling stays
 * outside games. See that module for explicit versioned membership approvals.
 * Restore belongs to SaveGame.restore: it returns fresh authorities. The game
 * swaps ALL references and rebuilds callbacks with those services. Solo/online
 * construct fresh hosts; ConsensusHost's explicit recovery composition replaces
 * its runner/services and reattaches its registered host listeners. Old authority
 * references never rebind. Clock remains unsaved per the
 * existing calendar policy. No session, queue, tick counter or connection goes
 * into a save, and no host adds a manifest entry.
 * @module hosts/contract
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** The deliberately small face, not a registry of host implementations. */
export const HOST_METHODS = Object.freeze(['submit', 'subscribe', 'tick', 'snapshot']);

/**
 * Check the face without importing any concrete host or transport.
 * @param {object} host Candidate. @returns {object} Same reference.
 * @throws {TypeError} Missing method; this checks shape, not semantics.
 */
export function assertHost(host) {
  for (const method of HOST_METHODS) {
    if (typeof host?.[method] !== 'function') throw new TypeError('Host method required: ' + method);
  }
  return host;
}

/**
 * Detach wishes BEFORE author callbacks; never invoke getters or freeze callers.
 * Shape validation is a data boundary, not gameplay permission or dispatch policy.
 * Extra plain fields are game-owned; operations are never normalized/coerced.
 * @param {object} input JSON record. @returns {object} Deeply frozen owned copy.
 * @throws {TypeError} Non-record, non-JSON data or missing operation name.
 */
export function copyWish(input) {
  const wish = copyData(input);
  if (!wish || typeof wish !== 'object' || Array.isArray(wish)) throw new TypeError('Wish record required');
  assertKey(wish.operation);
  return freezeData(wish);
}
