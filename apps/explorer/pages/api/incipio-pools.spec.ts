import { describe, expect, it, vi } from 'vitest';

import handler from './incipio-pools';

describe('incipio pool route', () => {
  it('returns the seeded address, token address and symbol without waiting for launchpad data', async() => {
    vi.stubEnv('INCIPIO_LAUNCHPAD_API_URL', 'https://launchpad.invalid');
    const response = { headers: new Map<string, string>(), statusCode: 0, body: undefined as unknown };
    const res = {
      setHeader(name: string, value: string) {
        response.headers.set(name, value);
      },
      status(code: number) {
        response.statusCode = code;
        return this;
      },
      json(body: unknown) {
        response.body = body;
      },
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await handler({} as never, res as never);
    expect(response.statusCode).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('max-age=60');
    const pools = (response.body as { pools: Array<{ address: string; tokenAddress: string; symbol: string }> }).pools;
    expect(pools.length).toBeGreaterThan(30);
    expect(pools[0]).toEqual(expect.objectContaining({ address: expect.any(String), tokenAddress: expect.any(String), symbol: expect.any(String) }));
    fetchMock.mockRestore();
  });
});
