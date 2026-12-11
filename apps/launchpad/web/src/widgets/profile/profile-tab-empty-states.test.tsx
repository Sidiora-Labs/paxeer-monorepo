// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const wallet = '0x' + 'e1'.repeat(20);
const watermark = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: '2026-12-11T09:00:00.000Z' };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => '/profile',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({ data: {}, isError: false }) }));
vi.mock('@/core/market/client', () => ({ browserStatsClient: () => null }));
vi.mock('./portfolio-transport', async importOriginal => {
  const actual = await importOriginal<typeof import('./portfolio-transport')>();
  const empty = {
    algorithm: 'proportional_floor_v1', decimals: 6, quoteAsset: 'USDL', version: 3, positionErrors: {},
    data: { positions: [], summary: { wallet: '0x' + 'e1'.repeat(20), basisQuality: 'complete', completeValueUsdlRaw: '0', pricedSubtotalUsdlRaw: '0', knownRealizedSubtotalUsdlRaw: '0', positionCount: 0, pricingQuality: 'priced', realizedPnlRaw: '0', snapshotId: 'snap-empty', unpricedAssetCount: 0, watermark } },
  };
  return {
    ...actual,
    usePortfolio: (_wallet: string, isOwner?: boolean) => ({ loadable: { state: 'ready', data: empty }, source: isOwner ? 'private' : 'public', owner: !!isOwner, refetch: () => {} }),
    usePositionPages: () => ({ positions: [], hasMore: false, loadingMore: false, moreError: null, loadMore: () => {} }),
  };
});
vi.mock('./account-transport', async importOriginal => {
  const actual = await importOriginal<typeof import('./account-transport')>();
  return { ...actual, extendedProfile: async () => { throw new actual.AccountApiError(404, 'NOT_FOUND'); } };
});
vi.mock('./activity-transport', async importOriginal => {
  const actual = await importOriginal<typeof import('./activity-transport')>();
  return {
    ...actual,
    useActivityLedger: () => ({ state: 'ready', ledger: { events: [], hasMore: false, next: undefined }, unavailable: null, error: null, loadingMore: false, moreError: false, loadMore: () => {}, retry: () => {} }),
  };
});
vi.mock('@/widgets/social/wallet-comments', () => ({ readWalletComments: async () => ({ data: { items: [] } }) }));

const { PositionsOpenClosed } = await import('./positions-open-closed');
const { ActivityTab } = await import('./activity-tab');
const { RepliesTab } = await import('./replies-tab');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const mounted: { root: Root; container: HTMLDivElement }[] = [];
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const view of mounted.splice(0)) {
    act(() => view.root.unmount());
    view.container.remove();
  }
});

async function waitForLine(container: HTMLElement): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const line = container.querySelector<HTMLElement>('[data-profile-empty]');
    if (line) return line;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  throw new Error(`no empty line in: ${container.innerHTML.slice(0, 400)}`);
}

type Tab = 'open' | 'closed' | 'replies' | 'activity';
function tab(name: Tab, isOwner: boolean): React.ReactElement {
  if (name === 'open' || name === 'closed') return <PositionsOpenClosed wallet={wallet} mode={name} isOwner={isOwner} />;
  if (name === 'replies') return <RepliesTab wallet={wallet} isOwner={isOwner} />;
  return <ActivityTab wallet={wallet} isOwner={isOwner} />;
}

/** One sentence per tab and role; the owner's ends with a quiet link that does what the old button did. */
const expected: Record<Tab, { owner: string; visitor: string; ownerLink: string | null }> = {
  open: { owner: 'No open positions yet, browse coins.', visitor: 'This wallet has no open positions from trades.', ownerLink: '/explore' },
  closed: { owner: 'No closed positions yet.', visitor: "This wallet hasn't closed a position yet.", ownerLink: null },
  replies: { owner: 'No replies yet, browse coins.', visitor: "This wallet hasn't replied to any coins yet.", ownerLink: '/explore' },
  activity: { owner: 'No activity yet, browse coins.', visitor: "This wallet hasn't moved any coins yet.", ownerLink: '/explore' },
};

describe('profile tab empty states', () => {
  it('profileTabEmptyStatesAreOneQuietLine', async () => {
    for (const name of ['open', 'closed', 'replies', 'activity'] as const) {
      for (const isOwner of [true, false]) {
        const label = `${name} ${isOwner ? 'owner' : 'visitor'}`;
        const container = mount(tab(name, isOwner));
        const line = await waitForLine(container);
        // The tab draws the line and nothing else: no icon, no bold title, no button, no toolbar.
        expect(container.querySelectorAll('[data-profile-empty]').length, label).toBe(1);
        expect(container.textContent?.trim(), label).toBe(line.textContent?.trim());
        expect(line.tagName, label).toBe('P');
        expect(container.querySelector('svg'), label).toBeNull();
        expect(container.querySelector('h1, h2, h3, h4, h5, h6'), label).toBeNull();
        expect(container.querySelector('button, input, [role="status"] svg'), label).toBeNull();
        // Centred muted text; 36 px above and below, so with the panel's 12 px it sits 48 px under the tabs and the card ends 48 px under it.
        const classes = line.className.split(/\s+/);
        expect(classes, label).toEqual(expect.arrayContaining(['text-center', 'text-sm', 'text-text-muted', 'py-9']));
        expect(classes.some(name => /^font-(semibold|bold)$/.test(name)), label).toBe(false);
        // One sentence.
        const text = line.textContent!.trim();
        expect(text.match(/[.!?]/g)?.length ?? 0, label).toBe(1);
        expect(text, label).toBe(isOwner ? expected[name].owner : expected[name].visitor);
        const link = line.querySelector('a');
        const href = isOwner ? expected[name].ownerLink : null;
        if (href) {
          expect(link?.getAttribute('href'), label).toBe(href);
          expect(link?.className ?? '', label).not.toMatch(/\bbg-|\brounded/);
          expect(text.endsWith(`${link!.textContent}.`), label).toBe(true);
        } else {
          expect(link, label).toBeNull();
        }
        act(() => { const view = mounted.pop()!; view.root.unmount(); view.container.remove(); });
      }
      expect(expected[name].owner).not.toBe(expected[name].visitor);
    }
  });
});
