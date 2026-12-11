import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { QueryClient as QueryClientType } from '@tanstack/react-query';
import { afterAll, describe, expect, it } from 'vitest';
import { SdkClient } from '@kindle/sdk';

// Node environment plus the globals of a real jsdom window (see status-bar.test.tsx). jsdom has no
// layout, so the cases below give the bar, the trigger and the tool strip explicit boxes.
interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.Event = dom.window.Event;
browserGlobals.CustomEvent = dom.window.CustomEvent;
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;
// The popover geometry tokens a menu reads when it is placed (values from src/app/tokens.css).
document.documentElement.style.setProperty('--sl-viewport-gutter', '12px');
document.documentElement.style.setProperty('--sl-popover-gap', '4px');

// One local origin answers every host with 404, so nothing leaves the machine.
const server: Server = createServer((request, response) => { request.resume(); response.statusCode = 404; response.end(); });
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
for (const name of ['DATA', 'GATEWAY', 'USER', 'METADATA', 'SOCIAL', 'PNL']) process.env[`NEXT_PUBLIC_${name}_API_URL`] = origin;
process.env.NEXT_PUBLIC_GATEWAY_URL = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { MarketClientContext } = await import('@/core/market/client');
const TerminalStatusBar = (await import('./index')).default;
const { terminalResetColumnsEvent } = await import('./model');

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: [origin] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http(origin) }, ssr: true, multiInjectedProviderDiscovery: false });

type Mounted = { root: Root; container: HTMLDivElement; queryClient: QueryClientType };

function mount(): Mounted {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <MarketClientContext.Provider value={client}><TerminalStatusBar poolAddress={null} /></MarketClientContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>,
    );
  });
  return { root, container, queryClient };
}

function unmount({ root, container, queryClient }: Mounted) {
  act(() => root.unmount());
  queryClient.clear();
  container.remove();
}

function box(element: Element, rect: { left: number; top: number; width: number; height: number }) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ ...rect, x: rect.left, y: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, toJSON: () => rect }),
  });
}

const toolLabels = ['Watchlist', 'Wallets tracker', 'PnL tracker', 'Feed', 'Trenches', 'Alpha tracker', 'Price alerts', 'Trending', 'Callouts'];

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe('terminal status bar placement', () => {
  it('terminalSettingsMenuStaysInViewport', () => {
    // A phone-sized viewport with the status bar on its last 28 px, directly above the bottom navigation.
    const viewport = { width: 390, height: 844 };
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: viewport.width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport.height });
    const mounted = mount();
    try {
      const bar = mounted.container.querySelector('[role="toolbar"]')!;
      box(bar, { left: 0, top: viewport.height - 28, width: viewport.width, height: 28 });
      const gear = mounted.container.querySelector<HTMLButtonElement>('button[aria-label="Terminal settings"]')!;
      expect(gear).not.toBeNull();
      box(gear, { left: 90, top: viewport.height - 26, width: 24, height: 24 });
      act(() => gear.click());
      const menu = document.querySelector<HTMLElement>('[role="menu"]');
      expect(menu).not.toBeNull();
      expect(gear.getAttribute('aria-expanded')).toBe('true');
      // The menu opens upwards from the bar's top edge: it is anchored to the bar, not given a
      // top coordinate below the trigger, which on a phone lands over the bottom navigation.
      expect(bar.contains(menu)).toBe(true);
      expect(menu!.className).toMatch(/(^|\s)bottom-full(\s|$)/);
      expect(menu!.style.top).toBe('');
      // It stays inside the viewport horizontally and keeps working.
      const left = Number.parseFloat(menu!.style.left || '0');
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left).toBeLessThan(viewport.width);
      const item = Array.from(menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(node => node.textContent === 'Reset column layout');
      expect(item).toBeDefined();
      let resets = 0;
      const onReset = () => { resets += 1; };
      window.addEventListener(terminalResetColumnsEvent, onReset);
      act(() => item!.click());
      window.removeEventListener(terminalResetColumnsEvent, onReset);
      expect(resets).toBe(1);
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(gear);
      // Escape closes it again and returns focus to the gear.
      act(() => gear.click());
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
      act(() => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(gear);
    } finally {
      unmount(mounted);
    }
  });

  it('terminalToolsReachableAtNarrowWidths', () => {
    const mounted = mount();
    try {
      const watchlist = Array.from(mounted.container.querySelectorAll('button')).find(button => button.textContent === 'Watchlist')!;
      const strip = watchlist.closest<HTMLElement>('[data-terminal-tools]');
      expect(strip).not.toBeNull();
      // Every tool stays in the strip; none is dropped at narrow widths.
      const labels = Array.from(strip!.querySelectorAll('a,button')).map(node => node.textContent);
      expect(labels).toEqual(toolLabels);
      // The strip shows 300 of 900 px: the rest sits past the right edge.
      let scrollLeft = 0;
      const scrolls: number[] = [];
      Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => 900 });
      Object.defineProperty(strip, 'clientWidth', { configurable: true, get: () => 300 });
      Object.defineProperty(strip, 'scrollLeft', { configurable: true, get: () => scrollLeft, set: (value: number) => { scrollLeft = value; } });
      Object.defineProperty(strip, 'scrollBy', {
        configurable: true,
        value: (options: ScrollToOptions) => {
          scrolls.push(options.left ?? 0);
          scrollLeft = Math.max(0, Math.min(600, scrollLeft + (options.left ?? 0)));
          strip!.dispatchEvent(new window.Event('scroll'));
        },
      });
      act(() => { window.dispatchEvent(new window.Event('resize')); });
      const control = (label: string) => mounted.container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(control('Show more terminal tools')).not.toBeNull();
      expect(control('Show earlier terminal tools')).toBeNull();
      // The controls sit beside the strip, not over the tools.
      expect(strip!.contains(control('Show more terminal tools'))).toBe(false);
      for (let step = 0; step < 6 && control('Show more terminal tools'); step += 1) act(() => control('Show more terminal tools')!.click());
      expect(scrolls.length).toBeGreaterThan(0);
      expect(scrolls.every(delta => delta > 0)).toBe(true);
      expect(scrollLeft).toBe(600);
      expect(control('Show more terminal tools')).toBeNull();
      expect(control('Show earlier terminal tools')).not.toBeNull();
      act(() => control('Show earlier terminal tools')!.click());
      expect(scrolls.at(-1)).toBeLessThan(0);
      // Once everything fits, the controls go away.
      Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => 300 });
      scrollLeft = 0;
      act(() => { window.dispatchEvent(new window.Event('resize')); });
      expect(control('Show more terminal tools')).toBeNull();
      expect(control('Show earlier terminal tools')).toBeNull();
    } finally {
      unmount(mounted);
    }
  });
});
