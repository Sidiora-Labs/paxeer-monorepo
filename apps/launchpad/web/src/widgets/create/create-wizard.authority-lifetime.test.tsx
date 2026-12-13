// @vitest-environment jsdom
import React, { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { RuntimeAuthorityProvider, useRuntimeAuthority } from '@/core/runtime-authority';
import { authorityServer, inlineDigests } from '@/core/runtime-authority.test-support';
import { ChainCreationAdapter, type FundingRead } from './creation-adapters';
import { verifyCost } from './creation-domain';
import type { CreationDraftV2 } from './creation-storage';

const counted = vi.hoisted(() => ({ controllers: [] as unknown[] }));
const creator = '0x1111111111111111111111111111111111111111' as const;

vi.mock('./creation-controller', async importOriginal => {
  const actual = await importOriginal<typeof import('./creation-controller')>();
  class CountedCreationController extends actual.CreationController {
    constructor(...args: ConstructorParameters<typeof actual.CreationController>) {
      super(...args);
      counted.controllers.push(this);
    }
  }
  return { ...actual, CreationController: CountedCreationController };
});

// The connected wallet: stable objects, as wagmi keeps them while nothing changes.
vi.mock('wagmi', async importOriginal => {
  const actual = await importOriginal<typeof import('wagmi')>();
  const account = { address: creator, chainId: 125 };
  const publicClient = { chain: { id: 125 } };
  const wallet = { data: { account: { address: creator }, chain: { id: 125 } } };
  const sign = { signMessageAsync: async () => '0x' };
  const switcher = { switchChainAsync: async () => ({ id: 125 }) };
  return {
    ...actual,
    useAccount: () => account,
    usePublicClient: () => publicClient,
    useWalletClient: () => wallet,
    useSignMessage: () => sign,
    useSwitchChain: () => switcher,
  };
});

vi.mock('@/core/network/contracts', async importOriginal => {
  const actual = await importOriginal<typeof import('@/core/network/contracts')>();
  const opticals = { data: [], isPending: false, error: null };
  const metadata = { data: undefined, isPending: false, error: null };
  return { ...actual, useReadOpticalRegistryGetAllOpticals: () => opticals, useReadOpticalRegistryGetOpticalMetadata: () => metadata };
});

const { default: CreateWizard } = await import('./create-wizard');
type Controller = import('./creation-controller').CreationController;

const realSetImmediate = globalThis.setImmediate;
const router: AppRouterInstance = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const reasons: (string | undefined)[] = [];
let root: Root | undefined;
let host: HTMLElement | undefined;

function AuthorityProbe() {
  reasons.push(useRuntimeAuthority().unavailableReason);
  return null;
}

beforeEach(() => {
  (globalThis as { jsdom?: { reconfigure(options: { url: string }): void } }).jsdom?.reconfigure({ url: 'https://localhost/create' });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  inlineDigests();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-01T12:00:00Z') });
  localStorage.clear();
  counted.controllers.length = 0;
  reasons.length = 0;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined; host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Lets the stand-in fetch, the response stream, the digests and the funding read finish between
 * fake ticks. With the digests answered inline (inlineDigests) that work is a chain of promise jobs
 * only, so a few turns of the event loop run it to the end whatever the machine's load; none of
 * them waits on a real timer.
 */
async function settle() {
  for (let index = 0; index < 3; index++) await new Promise(resolve => realSetImmediate(resolve));
}

async function advance(ms: number, step = 500) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(step, ms - elapsed)); await settle(); });
  }
}

function draft(): CreationDraftV2 {
  return {
    draftId: 'authority-lifetime-draft', version: 2, creator, chainId: 125, name: 'Lifetime', symbol: 'LIFE',
    description: '', tags: [], socialLinks: [], uploadRefs: [], firstBuyRaw: '0', opticalSelection: 'standard',
    updatedAt: Date.now(), feeStrategy: 0,
  };
}

test('create_wizard_keeps_one_controller_while_a_short_lived_authority_is_refreshed_for_five_minutes', async () => {
  // The authority arrives with 20 s of life, every time it is read.
  const server = authorityServer(() => ({ kind: 'authority', options: { lifeMs: 20_000 } }));
  vi.stubGlobal('fetch', server.fetch);

  // The funding read stays pending until released, as a slow chain read would.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(ChainCreationAdapter.prototype, 'readFunding').mockImplementation(async function (this: ChainCreationAdapter, value) {
    await gate;
    const cost = verifyCost(this.deployment, { revision: this.deployment.revision, decimals: 6, feeRaw: '1000000', gasRaw: '10' }, value.firstBuyRaw);
    return { cost, balances: { usdl: '5000000', pax: '1000', allowance: '1000000' }, blockHeight: '100', blockHash: `0x${'4'.repeat(64)}`, gasStage: 'creation', observedAt: Date.now() } satisfies FundingRead;
  });

  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AppRouterContext.Provider value={router}>
        <SearchParamsContext.Provider value={new URLSearchParams()}>
          <RuntimeAuthorityProvider>
            <AuthorityProbe />
            <QueryClientProvider client={new QueryClient()}>
              <CreateWizard />
            </QueryClientProvider>
          </RuntimeAuthorityProvider>
        </SearchParamsContext.Provider>
      </AppRouterContext.Provider>,
    );
    await settle();
  });
  await advance(1_000);
  expect(server.calls.length).toBeGreaterThanOrEqual(1);
  expect(counted.controllers).toHaveLength(1);
  expect(reasons[reasons.length - 1]).toBeUndefined();

  const controller = counted.controllers[0] as Controller;
  let outcome: { ok: true; intentId: string } | { ok: false; error: unknown } | undefined;
  const reviewed = controller.reviewDraft(draft()).then(
    value => { outcome = { ok: true, intentId: value.intentId }; },
    (error: unknown) => { outcome = { ok: false, error }; },
  );
  const settledAt = reasons.length;

  await advance(5 * 60_000);
  // Five minutes pass without a lapse and without rebuilding the controller...
  expect(reasons.slice(settledAt).filter(reason => reason !== undefined)).toEqual([]);
  expect(counted.controllers).toHaveLength(1);
  expect(outcome).toBeUndefined();
  // ...while the 20 s authority is read again before each expiry.
  expect(server.calls.length).toBeGreaterThanOrEqual(30);

  await act(async () => { release(); await reviewed; await settle(); });
  expect(outcome).toEqual({ ok: true, intentId: expect.any(String) });
  expect(controller.state.reviewed?.intentId).toBe((outcome as { intentId: string }).intentId);
  expect(counted.controllers).toHaveLength(1);
}, 120_000);
