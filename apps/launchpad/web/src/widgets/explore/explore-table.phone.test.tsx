// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, expect, test } from 'vitest';
import type { ExploreRow as Row } from './use-explore-rows';
import { ColumnSettings, defaultSettings, type ColumnVisibility, type ExploreSettings } from './column-settings';
import { ExploreTable } from './explore-table';

// jsdom has no layout engine: the viewport width behind matchMedia is set per case.
let viewportWidth = 1440;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? viewportWidth >= Number(min[1]) : max ? viewportWidth <= Number(max[1]) : false,
      media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    } as MediaQueryList;
  }) as typeof window.matchMedia;
});

let mounted: { root: Root; host: HTMLDivElement } | null = null;
async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>); });
  mounted = { root, host };
  return host;
}
afterEach(async () => {
  if (mounted) {
    const { root, host } = mounted;
    await act(async () => { root.unmount(); });
    host.remove();
  }
  mounted = null;
  viewportWidth = 1440;
});

const ok = (value: number) => ({ value, reason: null });
function coin(): Row {
  const pool = `0x${'1'.padStart(40, 'a')}`;
  return {
    poolAddress: pool, tokenAddress: `0x${'1'.padStart(40, 'b')}`, rank: 1, name: 'Coin number 1', symbol: 'CN1', image: '/coin.png', href: `/coin/${pool}`,
    mcapRaw: '12500000000', mcap: 12_500, mcapReason: null, circulatingMcapRaw: null, volume24hRaw: '3400000000', volume24h: 3_400,
    createdAtMs: Date.now() - 3 * 86_400_000, ageMs: 3 * 86_400_000, txns: 42, traders: 17, holders: 90, price: '0.0000125', priceReason: null,
    change5m: 1.2, change1h: -4.5, change6h: 8.25, change24h: 12.5, changes: { '5m': ok(1.2), '1h': ok(-4.5), '6h': ok(8.25), '24h': ok(12.5) },
    top10Share: 20, devShare: 2, sharesReason: null, stage: null, creator: null, description: null,
  } as Row;
}

function table(columns: ColumnVisibility, loading = false) {
  return (
    <ExploreTable
      rows={[coin()]} period="24h" sort={null} onSort={() => undefined} columns={columns} density="default"
      isStarred={() => false} onToggleStar={() => undefined} loading={loading} hasMore={false} loadingMore={false} moreError={false}
      onLoadMore={() => undefined} empty={null} disclosure={null} caption="Trending coins"
    />
  );
}

function headerTexts(node: HTMLElement): string[] {
  return [...node.querySelectorAll('thead th')].map(th => {
    const clone = th.cloneNode(true) as Element;
    clone.querySelectorAll('.sr-only').forEach(span => span.remove());
    return clone.textContent ?? '';
  });
}

const desktopOrder = ['Coin', 'Last 24h', 'Market cap', 'Change 24h', 'ATH', 'Age', 'Volume 24h', 'Traders 24h', 'Trades 24h', ''];
const phoneOrder = ['Coin', 'Market cap', 'Δ 24h', 'Last 24h', 'ATH', 'Age', 'Volume 24h', 'Traders 24h', 'Trades 24h', ''];

test('phoneTableShowsFiguresBeforeTheGraph', async () => {
  // Below sm: the market cap and the change come straight after the coin; the graph follows them.
  viewportWidth = 390;
  let node = await mount(table(defaultSettings.columns));
  expect(headerTexts(node)).toEqual(phoneOrder);
  let cells = [...node.querySelectorAll('tbody tr td')];
  expect(cells).toHaveLength(phoneOrder.length);
  expect(cells[1].textContent).toBe('$12.5K');
  expect(cells[2].textContent).toContain('12.5%');
  expect(cells[3].querySelector('svg, .sl-skeleton')).not.toBeNull();
  await act(async () => { mounted!.root.unmount(); });
  mounted!.host.remove();
  mounted = null;

  // The loading rows hold the same order.
  node = await mount(table(defaultSettings.columns, true));
  const skeleton = node.querySelector('tbody tr')!;
  expect(skeleton.children[3].querySelector('.sl-skeleton.w-\\[110px\\]')).not.toBeNull();
  expect(skeleton.children[1].querySelector('.sl-skeleton.w-\\[110px\\]')).toBeNull();
  await act(async () => { mounted!.root.unmount(); });
  mounted!.host.remove();
  mounted = null;

  // From sm up the order is unchanged.
  for (const width of [640, 1440]) {
    viewportWidth = width;
    node = await mount(table(defaultSettings.columns));
    expect(headerTexts(node)).toEqual(desktopOrder);
    cells = [...node.querySelectorAll('tbody tr td')];
    expect(cells[1].querySelector('svg, .sl-skeleton')).not.toBeNull();
    expect(cells[2].textContent).toBe('$12.5K');
    await act(async () => { mounted!.root.unmount(); });
    mounted!.host.remove();
    mounted = null;
  }

  // The column settings keep working at both widths: a hidden column leaves both orders.
  for (const [width, order] of [[390, phoneOrder], [1440, desktopOrder]] as const) {
    viewportWidth = width;
    let settings: ExploreSettings = { ...defaultSettings, columns: { ...defaultSettings.columns } };
    node = await mount(<ColumnSettings id="settings" settings={settings} onChange={patch => { settings = { ...settings, ...patch }; }} onClose={() => undefined} />);
    const label = [...node.querySelectorAll('li span[id]')].find(span => span.textContent?.startsWith('Last 24h'))!;
    const toggle = node.querySelector<HTMLElement>(`[aria-labelledby="${label.id}"]`)!;
    await act(async () => { toggle.click(); });
    expect(settings.columns.graph).toBe(false);
    await act(async () => { mounted!.root.unmount(); });
    mounted!.host.remove();
    mounted = null;

    node = await mount(table(settings.columns));
    expect(headerTexts(node)).toEqual(order.filter(text => text !== 'Last 24h'));
    expect(node.querySelectorAll('tbody tr td')).toHaveLength(order.length - 1);
    await act(async () => { mounted!.root.unmount(); });
    mounted!.host.remove();
    mounted = null;

    node = await mount(table({ ...defaultSettings.columns, change: false }));
    expect(headerTexts(node)).toEqual(order.filter(text => text !== 'Change 24h' && text !== 'Δ 24h'));
    await act(async () => { mounted!.root.unmount(); });
    mounted!.host.remove();
    mounted = null;
  }
});
