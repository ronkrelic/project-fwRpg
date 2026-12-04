/**
 * Public canon is the sole account-slot policy, shared with the solo example.
 * The process loads SQL through the unchanged production loader at startup.
 * Read for every insert; never cache a JavaScript default or mutate canon.
 * @module server/character-policy
 */
import { canon as publicCanon } from '../src/storage/default-canon.js';
export { publicCanon };
/** Missing, closed, zero or malformed policy fails closed, without deleting rows. */
export function characterCap(canon = publicCanon) {
  const value = canon.get('character-slots', 'default').default;
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Canon character limit is unavailable');
  return value;
}
