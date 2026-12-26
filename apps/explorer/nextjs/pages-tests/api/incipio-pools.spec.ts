import { getIncipioPoolsServerState, removeIncipioPoolLabels } from 'lib/address/incipioPools';
import handler from 'pages/api/incipio-pools';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pool = '0x0000000000000000000000000000000000000c11';
const token = '0x0000000000000000000000000000000000000d11';
const hiddenPool = '0x0000000000000000000000000000000000000c22';
const hiddenToken = '0x0000000000000000000000000000000000000d22';

function response(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async() => body } as Response;
}

function makeResponse() {
  const value = { headers: new Map<string, string>(), statusCode: 0, body: undefined as unknown };
  const res = {
    setHeader(name: string, header: string) {
      value.headers.set(name, header);
    },
    status(code: number) {
      value.statusCode = code;
      return this;
    },
    json(body: unknown) {
      value.body = body;
    },
  };
  return { value, res };
}

function resetState() {
  const state = getIncipioPoolsServerState();
  state.lastRefresh = 0;
  state.lastAttempt = 0;
  state.refreshPromise = undefined;
  state.hasGoodRead = false;
  state.retryIndex = 0;
  state.nextRetryAt = 0;
  if (state.retryTimer) clearTimeout(state.retryTimer);
  state.retryTimer = undefined;
  removeIncipioPoolLabels(new Set([ pool, hiddenPool ]));
}

async function route() {
  const result = makeResponse();
  await handler({} as never, result.res as never);
  return result.value;
}

describe('incipio pool route', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    resetState();
  });

  it('shares one launchpad read between concurrent requests', async() => {
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'launchpad.invalid');
    vi.stubEnv('NEXT_PUBLIC_API_PROTOCOL', 'https');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('public-coin-exclusions')) return response([]);
      if (String(url).includes('/v2/pools')) return response({ data: { items: [ { poolAddress: pool, tokenAddress: token } ] } });
      return response({ symbol: 'SHARED' });
    });
    const [ first, second ] = await Promise.all([ route(), route() ]);
    expect(first.body).toMatchObject({ complete: true });
    expect(second.body).toMatchObject({ complete: true });
    expect(fetchMock.mock.calls.filter(([ url ]) => String(url).includes('/v2/pools'))).toHaveLength(1);
  });

  it('answers after two seconds while the first read hangs', async() => {
    vi.useFakeTimers();
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => undefined));
    const pending = route();
    await vi.advanceTimersByTimeAsync(2_000);
    const result = await pending;
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(result.body).toMatchObject({ complete: false });
  });

  it('uses the complete cache header after a good read', async() => {
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'launchpad.invalid');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('public-coin-exclusions')) return response([]);
      if (String(url).includes('/v2/pools')) return response({ data: { items: [ { poolAddress: pool, tokenAddress: token } ] } });
      return response({ symbol: 'READY' });
    });
    const result = await route();
    expect(result.headers.get('Cache-Control')).toContain('max-age=60');
    expect(result.body).toMatchObject({ complete: true });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('retries a failed first read at five, ten, twenty, forty and sixty seconds', async() => {
    vi.useFakeTimers();
    vi.clearAllTimers();
    resetState();
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await route();
    const reads = () => fetchMock.mock.calls.length;
    expect(reads()).toBeGreaterThan(0);
    let previous = reads();
    for (const delay of [ 5_000, 10_000, 20_000, 40_000, 60_000 ]) {
      await vi.advanceTimersByTimeAsync(delay);
      expect(reads()).toBeGreaterThan(previous);
      previous = reads();
    }
  });

  it('keeps hidden pools and coins out, including when the hidden list fails', async() => {
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'launchpad.invalid');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('public-coin-exclusions')) return response([ hiddenPool, hiddenToken ]);
      if (String(url).includes('/v2/pools')) return response({ data: { items: [
        { poolAddress: hiddenPool, tokenAddress: token },
        { poolAddress: pool, tokenAddress: hiddenToken },
      ] } });
      return response({ symbol: 'VISIBLE' });
    });
    const result = await route();
    const pools = (result.body as { pools: Array<{ address: string }> }).pools;
    expect(pools.some(item => item.address === hiddenPool)).toBe(false);
    expect(pools.some(item => item.address === pool)).toBe(false);

    resetState();
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('hidden unavailable'));
    const uncertain = await route();
    const uncertainPools = (uncertain.body as { pools: Array<{ address: string }> }).pools;
    expect(uncertainPools.some(item => item.address === hiddenPool)).toBe(false);
    expect(uncertainPools.some(item => item.address === pool)).toBe(false);
    expect(uncertain.body).toMatchObject({ complete: false });
  });

  it('does not read, retry or log when the launchpad address is unset', async() => {
    vi.useFakeTimers();
    vi.clearAllTimers();
    resetState();
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', '');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockClear();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await route();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getIncipioPoolsServerState().retryTimer).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    expect(result.body).toMatchObject({ complete: true });
    expect(result.headers.get('Cache-Control')).toContain('max-age=60');
  });
});
