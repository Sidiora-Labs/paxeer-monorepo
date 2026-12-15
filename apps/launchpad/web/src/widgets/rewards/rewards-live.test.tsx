// @vitest-environment jsdom
import React, { act } from 'react';
import { encodeFunctionData, parseAbi } from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { accountEpoch, clearAccountSession, installAccountSession, requireAccount } from '../profile/account-transport';
import { rewardClaimFixture, type RewardClaimFixture } from './reward-claim.fixture';
import RewardsView from './rewards-view';

let fixture: RewardClaimFixture;
let client: object;

const refetch = vi.fn();
vi.mock('@/hooks/market/use-token-metadata', () => ({useTokenMetadataBatch: () => ({data: {}})}));
vi.mock('@/core/realtime/use-data-stream', () => ({useMarketTopics: vi.fn()}));

vi.mock('wagmi', async importOriginal => ({
  ...await importOriginal<typeof import('wagmi')>(),
  useAccount: () => ({address: fixture.owner, chainId: 125, connector: {getProvider: async () => fixture.provider}}),
  usePublicClient: () => client,
}));
vi.mock('@/core/runtime-authority', () => ({
  useRuntimeAuthority: () => ({authority: {...fixture.authority, preflight: async () => ({executionPermitted: true})}}),
}));
vi.mock('../profile/use-account-session', () => ({useAccountSession: () => ({})}));
vi.mock('../profile/use-private-account-query', () => ({
  usePrivateAccountQuery: (name: string) => ({
    refetch, owner: true, session: requireAccount(),
    data: name === 'referrals' ? {campaign: null} : {data: {items: name === 'rewards' ? [{
      rewardId: 'creator:1', wallet: fixture.owner, assetAddress: USDL_ADDRESS, programId: 'creator_fees',
      claimableRaw: '270000', claimedRaw: '0', earnedRaw: '270000',
    }] : []}},
  }),
}));

test.each(['confirm', 'cancel', 'timeout'])('mounted Claim with recording wallet: %s', async outcome => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  fixture = await rewardClaimFixture();
  fixture.state.preparationUnavailable = outcome === 'timeout';
  const previous = process.env.NEXT_PUBLIC_PNL_API_URL;
  process.env.NEXT_PUBLIC_PNL_API_URL = fixture.origin;
  const element = document.createElement('div');
  document.body.append(element);
  let root = createRoot(element);
  const wake = vi.fn();
  window.addEventListener('incipio:fees-claimed', wake);
  try {
    installAccountSession({
      wallet:fixture.owner,sessionId:crypto.randomUUID(),deviceLabel:'Web browser',scopes:['account'],
      accessExpiresAt:new Date(Date.now()+3600000).toISOString(),
      refreshExpiresAt:new Date(Date.now()+7200000).toISOString(),revokedAt:null,
    },'local-access',accountEpoch());
    let release!: () => void;
    const wait = new Promise<void>(resolve => {release = resolve;});
    client = {
      ...fixture.client,
      watchBlockNumber: vi.fn(),
      waitForTransactionReceipt: async () => {
        await wait;
        return fixture.client.getTransactionReceipt({hash:fixture.lastHash});
      },
    };
    await act(async () => root.render(<RewardsView/>));

    const button = element.querySelector<HTMLButtonElement>('[data-reward-id] button')!;
    if (outcome === 'cancel') {
      fixture.state.onSend = () => { throw Object.assign(new Error('User rejected request'), {code:4001}); };
      await act(async () => {
        button.click();
        await vi.waitFor(() => expect(fixture.provider.errors).toHaveLength(1));
      });
      expect(button.disabled).toBe(false);
      expect(button.textContent).toBe('Claim');
      expect(element.querySelector('[data-claim-state]')?.textContent).toBe('Claim cancelled in your wallet.');
      expect(fixture.provider.requests.filter(r=>r.method==='eth_sendTransaction')).toHaveLength(1);
      return;
    }
    await act(async () => {
      button.click();
      button.click();
      await vi.waitFor(()=>expect(fixture.lastHash).toBeTruthy());
    });
    expect(element.querySelector('[data-claim-state="pending"]')).toBeTruthy();
    expect(button.disabled).toBe(true);
    await act(async () => button.click());
    const sent = fixture.provider.requests.filter(r => r.method === 'eth_sendTransaction');
    expect(sent).toHaveLength(1);
    const tx = sent[0].params?.[0] as {to:string; value:string; data:string};
    expect(tx.to.toLowerCase()).toBe(CORE_DEPLOYMENT.feesRouter.toLowerCase());
    expect(BigInt(tx.value)).toBe(0n);
    expect(tx.data).toBe(encodeFunctionData({abi:parseAbi(['function claimFees(uint256)']),functionName:'claimFees',args:[1n]}));
    await act(async () => root.unmount());

    root = createRoot(element);
    await act(async () => root.render(<RewardsView/>));
    expect(element.querySelector('[data-claim-state="pending"]')?.getAttribute('data-claim-hash')).toBe(fixture.lastHash);
    await act(async () => {
      release();
      await vi.waitFor(()=>expect(wake).toHaveBeenCalledOnce());
    });
    expect(element.querySelector('[data-claim-state="confirmed"]')).toBeTruthy();
    expect(element.querySelector('[data-claim-state="confirmed"]')?.textContent?.match(/Claimed!/g)).toHaveLength(1);
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.provider.requests.filter(r=>r.method==='eth_sendTransaction')).toHaveLength(1);
    expect(fixture.provider.requests.filter(r=>r.method==='personal_sign')).toHaveLength(0);
  } finally {
    window.removeEventListener('incipio:fees-claimed',wake);
    await act(async () => root.unmount());
    element.remove();
    clearAccountSession(false);
    await fixture.close();
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PNL_API_URL;
    else process.env.NEXT_PUBLIC_PNL_API_URL=previous;
  }
});
