/**
 * The only way out of the application: every connection to another server goes through this function, so that nothing
 * can forget isolated mode. The linter refuses `fetch` everywhere else. The database is not reached through it.
 */
export function outboundFetch(isolated: boolean): typeof fetch {
  if (isolated) return async () => Promise.reject(new Error('Isolated mode: outbound connections are off'));
  return (input, init) => fetch(input, init);
}
