/**
 * Stateless, synchronous cross-authority commit ordering. No manifest entry,
 * snapshot, persisted identifier, or transaction-level event belongs here.
 * LAW: planning never mutates; installing never refuses. Every normal refusal
 * must happen while planning. Authorities own opaque plans and their own events.
 * @module core/transactions
 */
let active = false;
const linked = new WeakSet();

/**
 * Guard an authority's ordinary mutation entry points while it participates.
 * Hand-editors: call before the FIRST write, including event-free mutations.
 * @param {object} authority The exact object enrolled in runTransaction.
 * @returns {void} No result. @throws {Error} Reentrant linked-authority mutation.
 */
export function assertTransactionWritable(authority) {
  if (linked.has(authority)) throw new Error('Transaction mutation already in progress');
}

/**
 * Plan every operation, install every plan, then publish every normal event.
 * A participant implements planTransaction(request, previousPlan),
 * installTransaction(plan), and publishTransaction(plan). The previous opaque
 * token is supplied only for repeated enrollment of the SAME authority, allowing
 * its next pure plan to build on its earlier draft rather than overwrite it.
 * Each plan installs that operation's cumulative state but publishes only that
 * operation's notices. Tokens must be frozen objects, privately owned by their
 * authority. Use them only in this synchronous call; never save or replay them.
 *
 * Publishers use frozen payloads and isolate observer errors (as EventBus does).
 * Observers may read final states but MUST NOT mutate linked authorities.
 * There is deliberately no tx.committed event. Enrollment order is event order.
 * Zero operations is a successful no-op, including validation-only calls.
 * @param {object[]} operations Ordered {name, authority, request} operations.
 * @param {object} options {validateOnly?:boolean}; validate and discard if true.
 * @returns {void} No transaction state escapes or persists.
 * @throws {Error} Named plan refusal, invalid contract, nesting, or installer BUG.
 */
export function runTransaction(operations, { validateOnly = false } = {}) {
  if (active) throw new Error('Transaction already in progress; nesting refused');
  if (!Array.isArray(operations)) throw new TypeError('Transaction operations required');
  if (typeof validateOnly !== 'boolean') throw new TypeError('validateOnly must be boolean');
  active = true;
  const authorities = new Set();
  try {
    // Capture the complete contract before planning, and lock ALL participants
    // before any planner runs. Later enrollment cannot expose an unlocked peer.
    const entries = operations.map(operation => {
      const { name, authority, request } = operation ?? {};
      if (typeof name !== 'string' || !name) throw new TypeError('Transaction operation name required');
      const plan = authority?.planTransaction;
      const install = authority?.installTransaction;
      const publish = authority?.publishTransaction;
      if (![plan, install, publish].every(method => typeof method === 'function')) {
        throw new TypeError(name + ': transaction authority contract required');
      }
      authorities.add(authority); linked.add(authority);
      return { name, authority, request, plan, install, publish };
    });
    const previous = new Map();
    for (const entry of entries) {
      try {
        entry.token = entry.plan.call(entry.authority, entry.request, previous.get(entry.authority));
        if (!entry.token || typeof entry.token !== 'object' || !Object.isFrozen(entry.token)
          || typeof entry.token.then === 'function') throw new TypeError('Expected frozen synchronous plan');
        previous.set(entry.authority, entry.token);
      } catch (cause) { throw new Error(entry.name + ': ' + cause.message, { cause }); }
    }
    if (validateOnly) return;
    // INSTALL-TIME FAILURE IS A BUG, NOT A SCENARIO. State may be partially
    // applied and the error must propagate loudly. NO catch-and-compensate, undo,
    // or promise of rollback belongs here. Keep ALL fallible work in planners.
    for (const entry of entries) entry.install.call(entry.authority, entry.token);
    for (const entry of entries) entry.publish.call(entry.authority, entry.token);
  } finally {
    // Cleanup is guard lifetime only, never state compensation, even after a bug.
    for (const authority of authorities) linked.delete(authority);
    active = false;
  }
}
