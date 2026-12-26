/**
 * The only way out of the application: every connection to another server goes through this function, so that nothing
 * can forget isolated mode (ISOLATED_MODE). The linter refuses `fetch` everywhere else. `real` is for the tests.
 */
export function outboundFetch(isolated: boolean, real?: typeof fetch): typeof fetch {
  if (isolated) return async () => Promise.reject(new Error('Isolated mode: outbound connections are off'));
  return (input, init) => (real ?? fetch)(input, init);
}
