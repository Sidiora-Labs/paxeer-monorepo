// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { mock } from 'wagmi/connectors';
import { defineChain } from 'viem';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';

// Every read in this suite goes to a closed local port, so nothing leaves the box.
process.env.NEXT_PUBLIC_DATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_METADATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_GATEWAY_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_PNL_API_URL = 'http://127.0.0.1:1';

const { default: SidebarNav } = await import('./sidebar-nav');
const { default: TopBar } = await import('./top-bar');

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
  connectors: [mock({ accounts: ['0x1111111111111111111111111111111111111111'] })],
  transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) },
  multiInjectedProviderDiscovery: false,
});
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as unknown as AppRouterInstance;

const mounted: Root[] = [];
async function render(node: React.ReactNode) {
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
            <PathnameContext.Provider value="/">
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
  document.documentElement.removeAttribute('data-color-mode');
});

/** The one logo image inside the home link. */
function logo(container: HTMLElement) {
  const home = container.querySelector('a[href="/"][aria-label="incipio home"]');
  expect(home, 'home link named for incipio').not.toBeNull();
  const images = home!.querySelectorAll('img');
  expect(images).toHaveLength(1);
  return images[0];
}

test('shellShowsTheMarkAndTheWordmark', async () => {
  const { BRAND_LOGOS } = await import('@/core/brand');
  const shows = (image: HTMLImageElement, file: { src: string; src2x: string; width: number; height: number }) => {
    expect(image.getAttribute('alt')).toBe('incipio');
    expect(image.getAttribute('src')).toBe(file.src);
    expect(image.getAttribute('srcset')).toBe(`${file.src} 1x, ${file.src2x} 2x`);
    expect([image.getAttribute('width'), image.getAttribute('height')]).toEqual([String(file.width), String(file.height)]);
  };

  // Collapsed rail: the mark.
  shows(logo(await render(<SidebarNav />)), BRAND_LOGOS.mark);

  // Phone top bar: the mark.
  shows(logo(await render(<TopBar />)), BRAND_LOGOS.mark);

  // Expanded rail: the wordmark for the scheme the site is in, and no separate name beside it.
  window.localStorage.setItem('sidiora-rail-expanded', 'true');
  document.documentElement.setAttribute('data-color-mode', 'dark');
  const dark = await render(<SidebarNav />);
  shows(logo(dark), BRAND_LOGOS.wordmark.dark);
  expect(dark.querySelector('aside')!.textContent).not.toContain('Sidiora');

  document.documentElement.setAttribute('data-color-mode', 'light');
  const light = await render(<SidebarNav />);
  shows(logo(light), BRAND_LOGOS.wordmark.light);
});
