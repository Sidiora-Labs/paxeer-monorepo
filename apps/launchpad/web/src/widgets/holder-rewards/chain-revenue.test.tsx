import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { createPublicClient, decodeFunctionData, encodeFunctionData, http, zeroAddress } from 'viem';
import { CHAIN_LAUNCH_ABI, LAUNCHPAD_ADDRESS } from '@/core/network/contracts';
import { chainRevenueWriteRequest, readChainRevenue } from './chain-revenue';

describe('chain revenue', () => {
  test('uses only matching root market data across wallet recovery', async () => {
    const readContract = vi.fn().mockResolvedValue(0);
    const root = { ...createPublicClient({ transport: http('http://localhost') }), readContract };
    const initial = { poolAddress: LAUNCHPAD_ADDRESS, data: { chain: 0, epochs: [] }, error: '' };
    for (const holder of [undefined, zeroAddress]) {
      await expect(readChainRevenue(root, LAUNCHPAD_ADDRESS, holder, initial)).resolves.toEqual(initial.data);
    }
    expect(readContract).not.toHaveBeenCalled();
    await readChainRevenue(root, zeroAddress, undefined, initial);
    await readChainRevenue(root, LAUNCHPAD_ADDRESS, undefined, { ...initial, data: null });
    await readChainRevenue(root, LAUNCHPAD_ADDRESS, zeroAddress, { ...initial, data: { chain: 7, epochs: [] } });
    expect(readContract).toHaveBeenCalledTimes(3);
  });

  test('encodes one epoch claim with its registry number', function chainRevenueSingleClaimArguments() {
    const request = chainRevenueWriteRequest(7, 'claim', [3n]);
    expect(request.address).toBe(LAUNCHPAD_ADDRESS);
    const decoded = decodeFunctionData({ abi: CHAIN_LAUNCH_ABI, data: encodeFunctionData(request) });
    expect(decoded.functionName).toBe('claimChainRevenue');
    expect(decoded.args).toEqual([7, 3n]);
  });

  test('encodes all open epochs in one batch', function chainRevenueBatchClaimArguments() {
    const request = chainRevenueWriteRequest(7, 'batch', [1n, 3n, 4n]);
    const decoded = decodeFunctionData({ abi: CHAIN_LAUNCH_ABI, data: encodeFunctionData(request) });
    expect(decoded.functionName).toBe('claimChainRevenueBatch');
    expect(decoded.args).toEqual([7, [1n, 3n, 4n]]);
  });

  test('opens the next epoch with the chain number', function chainRevenueOpenArguments() {
    const request = chainRevenueWriteRequest(7, 'open');
    const decoded = decodeFunctionData({ abi: CHAIN_LAUNCH_ABI, data: encodeFunctionData(request) });
    expect(decoded.functionName).toBe('openChainRevenueEpoch');
    expect(decoded.args).toEqual([7]);
  });

  test('matches the published launchpad function names', function chainRevenueAbiNames() {
    const published = JSON.parse(readFileSync(resolve(process.cwd(), '../../../precompiles/launchpad/abi.json'), 'utf8')) as Array<{ type: string; name: string }>;
    const names = new Set(published.filter(item => item.type === 'function').map(item => item.name));
    for (const name of ['chainRevenueEpoch', 'chainRevenueClaimable', 'claimChainRevenue', 'claimChainRevenueBatch', 'openChainRevenueEpoch']) {
      expect(names.has(name)).toBe(true);
      expect(CHAIN_LAUNCH_ABI.some(item => item.type === 'function' && item.name === name)).toBe(true);
    }
  });
});
