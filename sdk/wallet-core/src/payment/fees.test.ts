import { describe, expect, it, vi } from 'vitest';
import { estimateFeeWei, feePolicy, type FeeProvider } from './index.js';

const GWEI = 1_000_000_000n;
const provider: FeeProvider = {
  getFeeData: async () => ({
    maxFeePerGas: 200n * GWEI,
    maxPriorityFeePerGas: 120n * GWEI,
    gasPrice: null,
  }),
};

describe('fee policy', () => {
  it.each([
    ['auto', 200n, 120n],
    ['economy', 180n, 108n],
    ['priority', 250n, 150n],
  ] as const)('resolves %s fees and estimates the maximum cost', async (feeMode, max, tip) => {
    const fees = await feePolicy(provider, { feeMode });
    expect(fees).toEqual({
      mode: feeMode,
      maxFeePerGas: max * GWEI,
      maxPriorityFeePerGas: tip * GWEI,
      source: 'rpc',
    });
    expect(estimateFeeWei(21000n, fees)).toBe(21000n * max * GWEI);
  });

  it('uses custom fees without reading the provider', async () => {
    const getFeeData = vi.fn(provider.getFeeData);
    expect(
      await feePolicy(
        { getFeeData },
        { feeMode: 'custom', customMaxFeeGwei: '200.5', customPriorityFeeGwei: '150' }
      )
    ).toEqual({
      mode: 'custom',
      maxFeePerGas: 200_500_000_000n,
      maxPriorityFeePerGas: 150n * GWEI,
      source: 'custom',
    });
    expect(getFeeData).not.toHaveBeenCalled();
    await expect(
      feePolicy(
        { getFeeData },
        { feeMode: 'custom', customMaxFeeGwei: '100', customPriorityFeeGwei: '101' }
      )
    ).rejects.toThrow('Priority fee');
    await expect(
      feePolicy(
        { getFeeData },
        { feeMode: 'custom', customMaxFeeGwei: 'invalid', customPriorityFeeGwei: '100' }
      )
    ).rejects.toThrow();
    expect(getFeeData).not.toHaveBeenCalled();
  });

  it('applies the fee floor and caps the tip at the maximum', async () => {
    const low: FeeProvider = {
      getFeeData: async () => ({
        maxFeePerGas: 90n * GWEI,
        maxPriorityFeePerGas: 300n * GWEI,
        gasPrice: null,
      }),
    };
    expect(await feePolicy(low, { feeMode: 'economy' })).toMatchObject({
      maxFeePerGas: 100n * GWEI,
      maxPriorityFeePerGas: 100n * GWEI,
    });
    expect(
      await feePolicy(provider, {
        feeMode: 'custom',
        customMaxFeeGwei: '2',
        customPriorityFeeGwei: '1',
      })
    ).toMatchObject({ maxFeePerGas: 100n * GWEI, maxPriorityFeePerGas: 100n * GWEI });
  });

  it('uses legacy gas prices and auto mode for incomplete custom settings', async () => {
    const legacy: FeeProvider = {
      getFeeData: async () => ({
        maxFeePerGas: null,
        maxPriorityFeePerGas: null,
        gasPrice: 200n * GWEI,
      }),
    };
    expect(await feePolicy(legacy, { feeMode: 'custom' })).toEqual({
      mode: 'auto',
      maxFeePerGas: 200n * GWEI,
      maxPriorityFeePerGas: 200n * GWEI,
      source: 'rpc',
    });
  });

  it('falls back to the floor when fee data is unavailable', async () => {
    const failed: FeeProvider = {
      getFeeData: async () => {
        throw new Error('RPC unavailable');
      },
    };
    expect(await feePolicy(failed, { feeMode: 'priority' })).toEqual({
      mode: 'priority',
      maxFeePerGas: 100n * GWEI,
      maxPriorityFeePerGas: 100n * GWEI,
      source: 'fallback',
    });
    const empty: FeeProvider = {
      getFeeData: async () => ({ maxFeePerGas: null, maxPriorityFeePerGas: null, gasPrice: null }),
    };
    expect(await feePolicy(empty, { feeMode: 'auto' })).toMatchObject({
      maxFeePerGas: 100n * GWEI,
      maxPriorityFeePerGas: 100n * GWEI,
      source: 'rpc',
    });
  });
});
