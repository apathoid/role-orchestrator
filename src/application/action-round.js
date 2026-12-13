import { pendingDependencies } from '../core/action-graph.js';

/** @import {Action, ReasonCode} from '../core/contracts.js' */
/** @import {Operation} from '../core/operation.js' */
/** @typedef {{stop: AbortController, completion: Promise<boolean>}} PendingAction */

/**
 * Run the model's selected action set. Wait for predecessor
 * termination only when the corresponding edge explicitly allows it.
 * Completion booleans report a confirmed terminal Attempt, not external
 * invocation success. Deferral without an Attempt must remain false.
 * @param {readonly Action[]} selected
 * @param {readonly Action[]} newlyAdmitted
 * @param {ReadonlyMap<string, Action>} actions
 * @param {Operation} state
 * @param {(action: Action, stop: AbortSignal) => Promise<boolean>} dispatch
 * @param {(action: Action, code: ReasonCode, resource?: string) => Promise<boolean>} defer
 * @param {Map<string, PendingAction>} pending
 * @param {'all_requested' | 'next_completion'} policy
 * @param {boolean} newUnseenResult
 */
export async function runActionRound(selected, newlyAdmitted, actions, state, dispatch, defer, pending, policy, newUnseenResult) {
  const terminal = new Set(state.attempts.filter(attempt => attempt.status === 'terminal').map(attempt => attempt.actionId));
  const accepted = new Set(state.events.flatMap(event => event.kind === 'controller.responded'
    ? event.decision.acceptedActionIds ?? [] : []));

  /** @param {Action} action @param {Promise<boolean>} [observed] @param {AbortSignal} [consumer] @returns {Promise<boolean>} */
  function run(action, observed, consumer) {
    if (consumer?.aborted) return Promise.resolve(false);
    if (terminal.has(action.actionId)) return Promise.resolve(true);
    const current = pending.get(action.actionId);
    // A previous round may have removed the shared task while an earlier
    // dependency was awaited. Preserve its confirmed result or error.
    // False is not terminal; retain the existing fresh-dispatch check if
    // the observed task no longer exists.
    if (observed && current?.completion !== observed)
      return observed.then(confirmed => confirmed ? true : run(action, undefined, consumer));
    if (current) return current.completion;
    const stop = new AbortController();
    // The admission graph is acyclic. Defer recursion to a microtask for long chains.
    const task = Promise.resolve().then(async () => {
      // Borrow only the existing promises for this consumer's edges,
      // before awaiting any one of them. No new work is started by capture.
      const edges = pendingDependencies(action, terminal, accepted).map(edge => ({
        edge, observed: pending.get(edge.actionId)?.completion,
      }));
      for (const {edge, observed} of edges) {
        if (stop.signal.aborted) return false;
        const predecessor = actions.get(edge.actionId);
        if (edge.kind === 'after_model_acceptance' || !predecessor || !await run(predecessor, observed, stop.signal)) {
          return stop.signal.aborted ? false : defer(action, 'INVALID_PROPOSAL', edge.actionId);
        }
        terminal.add(edge.actionId);
      }
      return stop.signal.aborted ? false : dispatch(action, stop.signal);
    }).then(confirmed => {
      // Publish the acknowledged fact to this round before deleting the
      // runtime task. False and rejected promises never become terminal.
      if (confirmed) terminal.add(action.actionId);
      return confirmed;
    }).finally(() => pending.delete(action.actionId));
    pending.set(action.actionId, { stop, completion: task });
    return task;
  }

  // The wait policy chooses when the Controller hears back. It does not
  // remove other actions the model already asked to dispatch.
  const tasks = selected.filter(action => !terminal.has(action.actionId)).map(action => run(action));
  for (const action of newlyAdmitted) void run(action).catch(() => {});
  if (policy === 'next_completion') {
    const completed = Promise.any(tasks.map(async task => {
      if (!await task) throw new Error('Action was deferred');
    }));
    // Even when the result is already available, the rest of the selected
    // actions continue, with their rejection handlers installed here.
    void completed.catch(() => {});
    if (newUnseenResult) return;
    try { await completed; } catch {
      // All actions were either deferred or rejected. Forward a storage
      // failure, if any, instead of silently turning it into a model outcome.
      const settled = await Promise.allSettled(tasks);
      const failure = settled.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    }
    return;
  }
  const results = await Promise.allSettled(tasks);
  const failure = results.find(result => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
}
