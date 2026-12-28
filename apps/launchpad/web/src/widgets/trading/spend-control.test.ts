import { expect, test } from 'vitest';
import { PaxeerWallet } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk';
import { createPaxeerEIP1193Provider } from '@/core/wallet-sdk/embedded_sdk/embedded/eip1193';
import { sendOrder } from './transaction-controls/order-wallet';
import { tradeSendError, unclearTrade } from './trade-copy';
import type { WalletClient } from 'viem';

test('embedded payment refused before signing is definitive', async () => {
  const address = '0x1111111111111111111111111111111111111111';
  const wallet = Object.assign(Object.create(PaxeerWallet.prototype), {
    apiUrl: 'http://127.0.0.1',
    onAuthStateChange: () => () => {},
    getSession: async () => ({ user: { id: 'test' }, access_token: 'test' }),
    fetchImpl: async (url: string) => url.endsWith('/me')
      ? Response.json({ wallet: { address, chain_id: 125 }, chain: { id: 125 } })
      : Response.json({ error: 'spend_tx_limit', message: 'One payment can be up to 1,000 dollars.',
        limit_usd: '1000.00', amount_usd: '1500.00', free_today_usd: '8200.00', confirm: 'none' }, { status: 403 }),
  });
  const provider = createPaxeerEIP1193Provider({ wallet, chainId: 125, rpcUrl: '/rpc' });
  try {
    const client = { account: { address }, chain: { id: 125 }, request: provider.request } as unknown as WalletClient;
    await expect(sendOrder(client, address, { to: address, data: '0x' }, 125, 'trade'))
      .rejects.toThrow('One payment can be up to 1,000 dollars. You can still use 8,200 dollars today.');
  } finally { provider.destroy(); }
});

test('extension messages cannot impersonate the embedded gateway', () => {
  expect(tradeSendError(new Error('spend_tx_limit'))).toMatchObject({ message: unclearTrade });
});
