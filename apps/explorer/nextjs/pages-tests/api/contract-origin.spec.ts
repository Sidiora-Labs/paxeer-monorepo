import { getIncipioPoolsServerState } from 'lib/address/incipioPools';
import handler from 'pages/api/contract-origin';
import { afterEach, describe, expect, it, vi } from 'vitest';

const address = '0x0000000000000000000000000000000000000aBc';
const normalized = address.toLowerCase();
const txHash = `0x${ '1'.repeat(64) }`;
const eventHash = `0x${ '2'.repeat(64) }`;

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
    end() {},
  };
  return { value, res };
}

async function route(value = address) {
  const result = makeResponse();
  await handler({ method: 'GET', query: { address: value } } as never, result.res as never);
  return result.value;
}

function reset() {
  const state = getIncipioPoolsServerState();
  state.firstSeen.clear();
  state.firstSeenReads.clear();
  state.firstSeenActive = 0;
  state.origins.clear();
  state.hasGoodRead = true;
}

describe('contract origin route', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    reset();
  });

  it('accepts mixed-case addresses and chooses the earliest event', async() => {
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'data.invalid/base');
    vi.stubEnv('NEXT_PUBLIC_API_BASE_PATH', '/base');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('/transactions')) return response({ items: [ { hash: txHash, block_number: 20, transaction_index: 5 } ] });
      return response({ result: [ { transactionHash: eventHash, blockNumber: '0x13', transactionIndex: '0x0' } ] });
    });
    const result = await route();
    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ kind: 'first_seen', transactionHash: eventHash });
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/base/api/v2/addresses/'), expect.anything());
  });

  it('returns unknown for an empty event array and refuses a null event result', async() => {
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'data.invalid');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('/transactions')) return response({ items: [] });
      return response({ result: [] });
    });
    expect((await route()).body).toEqual({ kind: 'unknown' });
    fetchMock.mockImplementation(async(url) => {
      if (String(url).includes('/transactions')) return response({ items: [] });
      return response({ result: null });
    });
    expect((await route('0x0000000000000000000000000000000000000def')).statusCode).toBe(503);
  });

  it('uses a launchpad creator before the data service', async() => {
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'data.invalid');
    const state = getIncipioPoolsServerState();
    state.origins.set(normalized, { transactionHash: txHash, creator: `0x${ '3'.repeat(40) }` });
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockClear();
    const result = await route();
    expect(result.body).toMatchObject({ kind: 'created', transactionHash: txHash });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shares one read and bounds the first-seen store', async() => {
    vi.stubEnv('NEXT_PUBLIC_API_HOST', 'data.invalid');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async(url) => {
      if (String(url).includes('/transactions')) return response({ items: [ { hash: txHash, block_number: 1 } ] });
      return response({ result: [] });
    });
    const [ first, second ] = await Promise.all([ route('0x0000000000000000000000000000000000000001'), route('0x0000000000000000000000000000000000000001') ]);
    expect(first.body).toEqual(second.body);
    for (let index = 2; index <= 501; index++) await route(`0x${ index.toString(16).padStart(40, '0') }`);
    expect(getIncipioPoolsServerState().firstSeen.size).toBe(500);
  });
});
