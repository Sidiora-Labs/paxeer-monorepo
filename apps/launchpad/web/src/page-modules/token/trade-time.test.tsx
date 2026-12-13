import { expect, it, vi } from 'vitest';
import { blockTime } from './trade-time';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/core/display-rpc', () => ({ displayRpc: () => ({ request }) }));

it('shares a block read and formats the exact timestamp in UTC', async () => {
  const hash = '0x' + 'a'.repeat(64);
  request.mockResolvedValueOnce({ hash, timestamp: '0x6553f100' });
  expect(await Promise.all([blockTime(hash), blockTime(hash)])).toEqual(Array(2).fill('2023-11-14T22:13:20.000Z'));
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith({ method: 'eth_getBlockByHash', params: [hash, false] });
});

it('does not cache a mismatched block', async () => {
  const hash = '0x' + 'b'.repeat(64);
  request.mockResolvedValueOnce({ hash: 'wrong', timestamp: '0x1' });
  await expect(blockTime(hash)).rejects.toThrow();
  request.mockResolvedValueOnce({ hash, timestamp: '0x1' });
  expect(await blockTime(hash)).toBe('1970-01-01T00:00:01.000Z');
});
