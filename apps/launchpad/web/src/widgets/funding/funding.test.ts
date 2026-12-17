import { expect, test, vi } from 'vitest';
import { WalletSessionController } from '@/core/wallet-sdk/session';
import { nativePAX, type WalletPublicClient } from '@/core/wallet-sdk/assets';
import { depositIntent, FundingTracker } from './funding';

test('a lagging public node is retried at latest without a numbered head', async () => {
  const sessions = new WalletSessionController(() => {});
  const address = '0x1111111111111111111111111111111111111111';
  sessions.select('injected', 'injected', address, 125, ['injected']);
  const getBalance = vi.fn().mockRejectedValueOnce(new Error('Block could not be found')).mockResolvedValue(0n);
  const rpc = { transport: {}, getChainId: async () => 125, getBalance } as unknown as WalletPublicClient;
  const committed = vi.fn();
  const tracker = new FundingTracker(rpc, sessions, depositIntent(address, nativePAX), committed);
  expect(await tracker.displayBalance()).toEqual({ state: 'balance_confirmed', balanceRaw: '0' });
  expect(getBalance).toHaveBeenCalledTimes(2);
  expect(getBalance).toHaveBeenLastCalledWith({ address, blockTag: 'latest' });
  expect(committed).not.toHaveBeenCalled();
  expect(tracker.snapshot.state).toBe('instructions');
});
