// The widget requests these in sequence. Start them together, but leave
// parsing, errors, cancellation and retries with the datafeed.
export function openingMetadata(
  get: (path: string, params?: Record<string, string>) => Promise<unknown>,
  routes: { config: string; symbols: string; time: string },
  pool: string
) {
  const pending = new Map<string, Promise<{ value: unknown; received: number }>>();
  function start(path: string, params?: Record<string, string>) {
    const response = get(path, params).then(value => ({ value, received: performance.now() }));
    pending.set(path, response);
    void response.catch(() => {}); // The frame may be removed before consuming this read.
  }
  return {
    prepare() {
      start(routes.config);
      start(routes.symbols, { symbol: pool.toLowerCase() });
      start(routes.time);
    },
    take(path: string, params?: Record<string, string>) {
      const first = pending.get(path);
      pending.delete(path);
      if (!first) return get(path, params);
      return first.then(({ value, received }) =>
        path === routes.time && typeof value === 'number'
          ? value + Math.floor((performance.now() - received) / 1000)
          : value
      );
    },
  };
}
