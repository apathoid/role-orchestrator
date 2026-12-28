/** @typedef {Awaited<ReturnType<typeof import('../main/runtime.js').openRuntime>>['api']} RuntimeApi */
/** @typedef {import('./local-control.js').ControlStreams} ControlStreams */
/** @param {() => RuntimeApi | undefined} api @returns {ControlStreams} */
export function controlStreams(api) {
  return {
    subscribe(operationId, listener) {
      const current = api();
      if (!current) return () => {};
      return current.subscribePresentation({ operationId }, listener);
    },
    pending: operationId => api()?.pendingInteractions(operationId) ?? [],
    respond: reply => api()?.respondInteraction(reply) ?? { kind: 'rejected', code: 'INTERACTION_UNAVAILABLE' },
  };
}
