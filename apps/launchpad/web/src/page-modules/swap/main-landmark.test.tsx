import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// The page bodies are stood in for: this suite only asks which landmark each page module renders itself.
vi.mock('@/widgets/swap/swap-panel', () => ({ default: () => <div data-swap-panel /> }));
vi.mock('@/widgets/meta-ag/best-route-swap', () => ({ default: () => <div data-best-route-panel /> }));
vi.mock('@/widgets/meta-ag/order-form', () => ({ default: () => <div data-order-form /> }));
vi.mock('@/widgets/meta-ag/open-orders-list', () => ({ default: () => <div data-open-orders /> }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/live/all',
  useRouter: () => ({ replace() {}, push() {} }),
  useSearchParams: () => new URLSearchParams('sort=viewers'),
}));
vi.mock('@/widgets/live/use-live-directory', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLiveDirectory: () => ({ state: { state: 'loading' }, entries: [], isRefreshing: false }),
  useLiveDirectoryContinuation: () => ({ entries: [], hasMore: false, loadMore() {}, loading: false, error: null }),
}));

const { default: SwapModule } = await import('./index');
const { default: MetaAgSwapModule } = await import('../meta-ag/swap/index');
const { default: MetaAgOrdersPage } = await import('../meta-ag/orders/index');
const { default: LiveAllModule } = await import('../live/all');

test('r008ShellPagesRenderNoSecondMainLandmark', () => {
  // The app shell already wraps every route in <main id="main-content">; a page adds none of its own.
  const pages: [string, React.ReactElement][] = [
    ['swap', <SwapModule key="swap" />],
    ['best-route swap', <MetaAgSwapModule key="meta-swap" />],
    ['orders', <MetaAgOrdersPage key="orders" />],
    ['live all', <LiveAllModule key="live-all" />],
  ];
  const landmarks = pages.map(([name, page]) => {
    const html = renderToStaticMarkup(<main id="main-content">{page}</main>);
    return [name, (html.match(/<main\b|role="main"/g) ?? []).length];
  });
  expect(Object.fromEntries(landmarks)).toEqual({ swap: 1, 'best-route swap': 1, orders: 1, 'live all': 1 });
});
