import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { afterAll, expect, test } from 'vitest';
import { SdkClient } from '@kindle/sdk';

// jsdom swaps AbortController while fetch stays undici, so run in node and install only the missing browser globals (as global-search.idle.test.tsx does).
interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000/search', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = ((query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
})) as unknown as typeof dom.window.matchMedia;
browserGlobals.matchMedia = dom.window.matchMedia;

const requestId = '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01';
/** Local origin: every search answers with no rows, every other read is not served. */
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://local');
  request.resume();
  request.on('end', () => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/v2/search') {
      response.statusCode = 200;
      response.end(JSON.stringify({ requestId, generatedAt: '2026-10-13T05:09:44.463Z', nextCursor: null, quality: 'complete', revision: '1', watermark: null, data: { items: [] } }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'NOT_FOUND', requestId, retryable: false, retryAfterMs: null, fieldErrors: [], details: null }));
  });
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const previousOrigins = [process.env.NEXT_PUBLIC_DATA_API_URL, process.env.NEXT_PUBLIC_METADATA_API_URL, process.env.NEXT_PUBLIC_GATEWAY_URL];
process.env.NEXT_PUBLIC_DATA_API_URL = origin;
process.env.NEXT_PUBLIC_METADATA_API_URL = origin;
process.env.NEXT_PUBLIC_GATEWAY_URL = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime');
const { MarketClientContext } = await import('@/core/market/client');
const { default: GlobalSearch, openSearchPalette, closeSearchPalette } = await import('./global-search');
const { SearchView } = await import('@/page-modules/search');
const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as unknown as React.ContextType<typeof AppRouterContext>;
const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [index, key] of ['NEXT_PUBLIC_DATA_API_URL', 'NEXT_PUBLIC_METADATA_API_URL', 'NEXT_PUBLIC_GATEWAY_URL'].entries()) {
    const value = previousOrigins[index];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  dom.window.close();
});

function mount(node: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppRouterContext.Provider value={router}>
          <MarketClientContext.Provider value={client}>{node}</MarketClientContext.Provider>
        </AppRouterContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  return () => {
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
    document.body.innerHTML = '';
  };
}

const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;

/** What a keystroke does: it edits whichever element has focus, if that is a text field. */
function typeIntoFocus(text: string) {
  const target = document.activeElement;
  act(() => {
    target?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: text, bubbles: true, cancelable: true }));
    if (target instanceof dom.window.HTMLInputElement) {
      setValue.call(target, target.value + text);
      target.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    }
  });
}

function clearButton() {
  return document.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');
}

function clearAndTypeAgain(where: string) {
  const field = document.querySelector<HTMLInputElement>('input[role="combobox"]');
  expect(field, where).not.toBeNull();
  act(() => field!.focus());
  typeIntoFocus('pax');
  expect(field!.value, where).toBe('pax');
  const clear = clearButton();
  expect(clear, where).not.toBeNull();
  // A pointer click focuses the button first, then activates it.
  act(() => {
    clear!.focus();
    clear!.click();
  });
  expect(field!.value, where).toBe('');
  expect(clearButton(), where).toBeNull();
  expect(document.activeElement, where).toBe(field);
  typeIntoFocus('d');
  expect(field!.value, where).toBe('d');
}

async function clearSearchKeepsFocusInTheField() {
  const closeDialog = mount(<GlobalSearch />);
  try {
    act(() => openSearchPalette());
    clearAndTypeAgain('dialog');
    act(() => closeSearchPalette());
  } finally {
    closeDialog();
  }

  const closePage = mount(<SearchView initialQuery="" />);
  try {
    clearAndTypeAgain('page');
  } finally {
    closePage();
  }
}

test(clearSearchKeepsFocusInTheField.name, clearSearchKeepsFocusInTheField);
