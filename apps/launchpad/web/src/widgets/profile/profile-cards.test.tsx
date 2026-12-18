// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fixture = vi.hoisted(() => ({
  owner: false,
  history: 'unsupported' as 'unsupported' | 'ready',
  observedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => '/profile/0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({ data: {} }) }));
vi.mock('@/widgets/social/use-follow', () => ({
  useFollowStats: () => ({ state: 'ready', data: { followers: '12', following: '3' } }),
}));
vi.mock('./portfolio-transport', async original => {
  const actual = await original<typeof import('./portfolio-transport')>();
  const summary = () => ({
    wallet: '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154', basisQuality: 'complete', completeValueUsdlRaw: '1843410000', pricedSubtotalUsdlRaw: '1843410000',
    knownRealizedSubtotalUsdlRaw: '0', positionCount: 0, pricingQuality: 'priced', realizedPnlRaw: '125000000',
    snapshotId: 'snap', unpricedAssetCount: 0,
    watermark: { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: fixture.observedAt },
  });
  return {
    ...actual,
    usePortfolio: () => ({
      owner: fixture.owner,
      refetch: () => {},
      loadable: { state: 'ready', data: { decimals: 6, quoteAsset: 'USDL', data: { positions: [], summary: summary() } } },
    }),
    useValueHistory: () => fixture.history === 'ready'
      ? { state: 'ready', data: { items: [
        { time: '2026-12-10T00:00:00Z', completeValueUsdlRaw: '1700000000', pricedSubtotalUsdlRaw: '1700000000' },
        { time: '2026-12-11T00:00:00Z', completeValueUsdlRaw: '1843410000', pricedSubtotalUsdlRaw: '1843410000' },
      ] } }
      : { state: 'unsupported', operation: 'GET /v3/wallets/{wallet}/portfolio/history', status: 404, notServed: true, message: 'Not served' },
  };
});

const { PortfolioBlock } = await import('./portfolio-block');
const { PnlSummary } = await import('./pnl-summary');
const { TopTrades } = await import('./top-trades');
const { default: ProfileStats } = await import('./profile-stats');
const { default: ProfileTabs } = await import('./profile-tabs');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient();
  act(() => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  mounted = { root, container };
  return container;
}
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
  fixture.owner = false;
  fixture.history = 'unsupported';
});

const tokens = (element: Element | null) => (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const wallet = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';

describe('money card', () => {
  it('portfolioBlockRangeTopRightOnlyWithHistory', () => {
    fixture.owner = true;
    fixture.history = 'ready';
    const container = mount(<PortfolioBlock wallet={wallet} isOwner />);
    const head = container.querySelector('[data-portfolio-head]')!;
    const controls = head.querySelector('[data-portfolio-controls]')!;
    // Ranges and the collapse chevron sit at the top right, beside the value.
    expect(controls.querySelector('[role="radiogroup"][aria-label="Time range"]')).not.toBeNull();
    expect(controls.querySelector('button[aria-label="Collapse portfolio chart"]')).not.toBeNull();
    expect(head.querySelector('#portfolio-value-title')!.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The quote and Deposit form the balance line under the value.
    const balance = container.querySelector('[data-portfolio-balance]')!;
    expect(balance.textContent).toContain('USDL');
    expect(balance.textContent).toContain('Deposit');
    act(() => mounted!.root.unmount());
    mounted = null;

    fixture.owner = false;
    fixture.history = 'unsupported';
    const visitor = mount(<PortfolioBlock wallet={wallet} isOwner={false} />);
    const visitorControls = visitor.querySelector('[data-portfolio-controls]')!;
    expect(visitorControls.querySelector('[role="radiogroup"]')).toBeNull();
    expect(visitorControls.querySelector('button[aria-label="Collapse portfolio chart"]')).not.toBeNull();
  });

  it('portfolioBlockFormatsValueWithoutActivityDate', () => {
    const container = mount(<PortfolioBlock wallet={wallet} isOwner={false} />);
    expect(container.textContent).not.toContain('As of');
    const fraction = Array.from(container.querySelectorAll('span')).find(node => node.textContent === '.41')!;
    expect(tokens(fraction)).toEqual(expect.arrayContaining(['text-text-muted']));
    expect(tokens(fraction.previousElementSibling)).toEqual(expect.arrayContaining(['font-bold']));
  });

  it('switches profile sections through local history', () => {
    const container = mount(<ProfileTabs isOwner={false} panels={{}} />);
    const replace = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    try {
      act(() => container.querySelector<HTMLButtonElement>('#profile-tabs-tab-activity')!.click());
      expect(replace).toHaveBeenCalledWith(null, '', `/profile/${wallet}?tab=activity`);
    } finally {
      replace.mockRestore();
    }
  });

  it('profileTabsSemiboldUnderlineTabs', () => {
    const container = mount(<ProfileTabs isOwner={false} panels={{ open: <p>Nothing open</p> }} />);
    const strip = container.querySelector('[role="tablist"]')!.parentElement!;
    expect(tokens(strip)).toEqual(expect.arrayContaining(['[&_[role=tab]]:font-semibold']));
    const tab = container.querySelector('[role="tab"][aria-selected="true"]')!;
    // The chosen tab carries the underline.
    expect(tab.querySelector('span[aria-hidden="true"].bg-text')).not.toBeNull();
  });
});

describe('person card blocks', () => {
  it('pnlSummaryRealizedAndUnrealizedAsSmallCards', () => {
    const container = mount(<PnlSummary wallet={wallet} isOwner={false} />);
    const rows = Array.from(container.querySelectorAll('[data-pnl-row]'));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(tokens(row)).toEqual(expect.arrayContaining(['flex', 'justify-between', 'rounded-sm', 'bg-surface-2']));
      const title = row.querySelector('dt')!;
      expect(tokens(title)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
      expect(tokens(title)).not.toContain('uppercase');
    }
    expect(rows[0].querySelector('dt')!.textContent).toBe('Realized');
    expect(rows[0].querySelector('dd')!.textContent).toContain('+');
    expect(tokens(rows[0].querySelector('dd'))).toEqual(expect.arrayContaining(['font-semibold', 'tabular-nums', 'text-success']));
    expect(rows[1].querySelector('dt')!.textContent).toBe('Unrealized');
    expect(rows[1].querySelector('dd [aria-label="No data"]')).not.toBeNull();
  });

  it('profileStatsFiguresValueOverLabelCentred', () => {
    const container = mount(<ProfileStats wallet={wallet} createdAt="2025-03-14T10:00:00Z" />);
    const list = container.querySelector('dl:not([aria-hidden])')!;
    expect(tokens(list)).toEqual(expect.arrayContaining(['justify-center']));
    const figures = Array.from(list.children);
    expect(figures.map(figure => figure.querySelector('dt')!.textContent)).toEqual(['Followers', 'Following', 'Joined']);
    for (const figure of figures) {
      // Value over label: a centred column.
      expect(tokens(figure)).toEqual(expect.arrayContaining(['flex-col', 'items-center']));
      expect(tokens(figure.querySelector('dd'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'tabular-nums']));
      expect(tokens(figure.querySelector('dt'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    }
    act(() => mounted!.root.render(<ProfileStats wallet={wallet} createdAt={null} />));
    expect(container.textContent).not.toContain('Joined');
  });
});

describe('right card', () => {
  it('topTradesEmptyStateCentredTitleOverMutedText', () => {
    const container = mount(<TopTrades wallet={wallet} isOwner={false} />);
    const empty = container.querySelector('[data-top-trades-empty]')!;
    expect(tokens(empty)).toEqual(expect.arrayContaining(['flex-col', 'items-center', 'text-center']));
    const [title, body] = Array.from(empty.children);
    expect(title.textContent).toBe('No fully closed positions yet.');
    expect(tokens(title)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-text']));
    expect(tokens(body)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  });
});
