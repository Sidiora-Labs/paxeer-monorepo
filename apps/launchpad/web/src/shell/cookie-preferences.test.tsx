// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';

// Every read in this suite goes to a closed local port, so nothing leaves the box.
process.env.NEXT_PUBLIC_DATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_METADATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_GATEWAY_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_PNL_API_URL = 'http://127.0.0.1:1';

const { ShellFooter } = await import('./platform-metrics');
const { default: CookieBanner } = await import('@/ui/shared/cookie-banner');
const { default: PlatformRulesModal, RULES_AGREED_KEY } = await import('@/ui/shared/platform-rules-modal');
const { default: DoNotSellPage } = await import('@/app/docs/do-not-sell/page');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = (query: string) =>
    ({
      matches: /min-width/.test(query),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

const chain = defineChain({
  id: 125,
  name: 'Closed local boundary',
  nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:1'] } },
});
const config = createConfig({
  chains: [chain],
  connectors: [],
  transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) },
  multiInjectedProviderDiscovery: false,
});
const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
} as unknown as AppRouterInstance;

const mounted: Root[] = [];
async function render(node: React.ReactNode, pathname: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(root);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <WagmiProvider config={config}>
        <QueryClientProvider client={queries}>
          <AppRouterContext.Provider value={router}>
            <PathnameContext.Provider value={pathname}>
              <WalletRuntimeProvider>{node}</WalletRuntimeProvider>
            </PathnameContext.Provider>
          </AppRouterContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  });
  return container;
}

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
  window.localStorage.clear();
});

const notice = () => document.querySelector<HTMLElement>('[data-cookie-banner]');
const preferencesEntry = (scope: ParentNode) =>
  [...scope.querySelectorAll<HTMLElement>('button, a')].find(
    (item) => item.textContent?.trim() === 'Cookie preferences'
  );

async function cookiePreferencesCanBeReopened() {
  // A visitor who declined earlier, reading the policy on /docs where the rules dialog stays closed.
  window.localStorage.clear();
  window.localStorage.setItem('sidiora_cookie_consent', 'declined');
  expect(window.localStorage.getItem(RULES_AGREED_KEY)).toBeNull();
  const container = await render(
    <>
      <PlatformRulesModal />
      <CookieBanner />
      <DoNotSellPage />
      <ShellFooter />
    </>,
    '/docs/do-not-sell'
  );
  expect(notice()).toBeNull();

  // The entry sits beside the legal links, and the legal links themselves are unchanged.
  const legal = container.querySelector('footer nav[aria-label="Legal"]')!;
  expect([...legal.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
    'Terms',
    'Privacy',
    'Trademarks',
    'DMCA',
    'Do not sell my data',
  ]);
  const entry = preferencesEntry(legal)!;
  expect(entry).toBeDefined();
  expect(entry.tagName).toBe('BUTTON');

  // Opening it shows the notice with the stored choice, and focus moves into the notice.
  entry.focus();
  await act(async () => entry.click());
  const reopened = notice()!;
  expect(reopened).not.toBeNull();
  expect(reopened.textContent).toContain('Declined');
  const choice = (label: string) =>
    [...notice()!.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
  expect(choice('Decline').getAttribute('aria-pressed')).toBe('true');
  expect(choice('Accept').getAttribute('aria-pressed')).toBe('false');
  expect(reopened.contains(document.activeElement)).toBe(true);

  // Closing without a change keeps the stored choice and returns focus to the entry.
  await act(async () => choice('Close').click());
  expect(notice()).toBeNull();
  expect(window.localStorage.getItem('sidiora_cookie_consent')).toBe('declined');
  expect(document.activeElement).toBe(entry);

  // The policy points at the entry that exists, and offers it in place.
  const policy = renderToStaticMarkup(<DoNotSellPage />);
  expect(policy).not.toContain('cookie consent banner displayed when you first visit');
  expect(policy).toContain('Cookie preferences');
  const article = container.querySelector('article')!;
  const inPolicy = preferencesEntry(article)!;
  expect(inPolicy).toBeDefined();
  await act(async () => inPolicy.click());
  expect(notice()).not.toBeNull();
  await act(async () => choice('Accept').click());
  expect(window.localStorage.getItem('sidiora_cookie_consent')).toBe('accepted');
}
test(cookiePreferencesCanBeReopened.name, cookiePreferencesCanBeReopened);
