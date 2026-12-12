// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { encodeFunctionData, toHex, type EIP1193Provider } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import FeesRouter from '@/core/network/abis/FeesRouter.json';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { accountEpoch, clearAccountSession, installAccountSession, requireAccount } from '@/widgets/profile/account-transport';
import { RewardClaimRecovery, type RewardClaimAuthority, type RewardClaimClient } from '@/widgets/rewards/reward-claim-recovery';
import { createPaxeerEIP1193Provider } from './eip1193';
import type { PaxeerWallet } from './sdk';

test('creator fees go through the embedded bridge in one request', async () => {
  const { address } = privateKeyToAccount(generatePrivateKey());
  const router = CORE_DEPLOYMENT.feesRouter;
  const hash = toHex(1, { size: 32 });
  const sendTransaction = vi.fn(async () => ({ address, chain_id: 125, tx_hash: hash }));
  const provider = createPaxeerEIP1193Provider({
    chainId: 125, rpcUrl: '/mock',
    wallet: {
      getSession: async () => ({ user: { id: 'fixture' }, access_token: crypto.randomUUID() }),
      getWallet: async () => ({ wallet: { address, chain_id: 125 }, chain: { id: 125 } }),
      onAuthStateChange: () => () => {}, sendTransaction,
    } as unknown as PaxeerWallet,
    fetchImpl: async () => Response.json({ result: '0x0' }),
  });
  const request = vi.spyOn(provider, 'request');
  installAccountSession({
    wallet: address, sessionId: crypto.randomUUID(), deviceLabel: 'Web browser',
    accessExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(), revokedAt: null, scopes: ['account'],
  }, crypto.randomUUID(), accountEpoch());
  try {
    const scope = requireAccount(address);
    const authority = {
      revision: { revisionSha256: 'a'.repeat(64) }, expiresAt: Date.now() + 60000,
      network: { network: { chainId: 125, addresses: { FeesRouter: router } } },
    } as unknown as RewardClaimAuthority;
    const recovery = new RewardClaimRecovery(localStorage, scope, () => ({
      scope, address, chainId: 125, authority,
    }), {} as RewardClaimClient);
    const start = performance.now();
    const claim = await recovery.broadcast('creator:1', {
      data: { estimatedGasPaxRaw: '100000', transactionRequest: {
        chainId: '125', from: address, to: router, valueRaw: '0', gasLimitRaw: '100000',
        data: encodeFunctionData({ abi: FeesRouter, functionName: 'claimFees', args: [1n] }),
        maxFeePerGasRaw: null, maxPriorityFeePerGasRaw: null,
      } },
      generatedAt: new Date().toISOString(), nextCursor: null, quality: 'complete',
      requestId: crypto.randomUUID(), revision: '1', watermark: null,
    }, provider as EIP1193Provider);
    const methods = request.mock.calls.map(([req]) => req.method);
    console.info('claim ms', Math.round(performance.now() - start), methods);
    expect(claim.hash).toBe(hash);
    expect(methods.filter(method => /send|sign/i.test(method))).toEqual(['eth_sendTransaction']);
    expect(sendTransaction).toHaveBeenCalledTimes(1);
  } finally {
    clearAccountSession(false);
    localStorage.clear();
    provider.destroy();
  }
});
