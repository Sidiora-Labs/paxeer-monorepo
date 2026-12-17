import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { QueryClient as QueryClientType } from '@tanstack/react-query';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import { SdkClient } from '@kindle/sdk';
import { sameRead, v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

// Node environment with a real jsdom window's globals installed (see views.test.tsx).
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
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

// The board reads the recorded core/api v2 bytes (IF_RANKINGS new, IF_STATS_BATCH, IF_POOL_LIST sort=new) from a local origin.
const { realToken: recordedToken } = v2Reads.pools;
const exampleToken = '0x' + '3'.repeat(40);
const recordedMetadata = {
  [recordedToken]: { token_address: recordedToken, name: 'Chaotic Rocket', symbol: 'CHAROC', images: { logo: null } },
  [exampleToken]: { token_address: exampleToken, name: 'Lil Black Bull', symbol: 'LILAN', images: { logo: null } },
};
const recordedReads = [v2Reads.responses.rankingsNew, v2Reads.responses.statsBatch, v2Reads.responses.poolListNew];
const server: Server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk as Buffer));
  request.on('end', () => {
    const method = request.method ?? 'GET', url = request.url ?? '', body = Buffer.concat(chunks).toString('utf8');
    const read = recordedReads.find(entry => sameRead(entry, method, new URL(url, 'http://replay.invalid'), body));
    const answer = read ? { status: read.status, body: read.body as unknown, headers: read.headers }
      : method === 'GET' && url.startsWith('/metadata/batch?addresses=') ? { status: 200, body: recordedMetadata as unknown, headers: {} }
        : { status: 404, body: undefined, headers: {} };
    response.statusCode = answer.status;
    for (const [name, value] of Object.entries(answer.headers ?? {})) response.setHeader(name, value);
    if (answer.body === undefined) { response.end(); return; }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(answer.body));
  });
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
process.env.NEXT_PUBLIC_DATA_API_URL = origin;
process.env.NEXT_PUBLIC_METADATA_API_URL = origin;
process.env.NEXT_PUBLIC_GATEWAY_URL = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { MarketClientContext } = await import('@/core/market/client');
const trenches = await import('./trenches');
const TerminalTrenchesView = trenches.default;

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

function mount(node: React.ReactElement): { root: Root; container: HTMLDivElement; queryClient: QueryClientType } {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <MarketClientContext.Provider value={client}>{node}</MarketClientContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>,
    );
  });
  return { root, container, queryClient };
}

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Condition not met in time');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe('trenches board without served graduation data', () => {
  it('trenchesHidesUnservedPanels', async () => {
    const { root, container, queryClient } = mount(<TerminalTrenchesView />);
    try {
      await waitFor(() => container.querySelectorAll('ul[aria-label="New pairs"] > li').length === 2);
      // Only the served column is laid out; the two graduation columns are not reserved as empty panels.
      const columns = Array.from(container.querySelectorAll('section')).map(section => section.getAttribute('aria-label'));
      expect(columns).toEqual(['New pairs']);
      const text = container.textContent ?? '';
      expect(text).not.toContain('About to graduate is not available yet');
      expect(text).not.toContain('Graduated is not available yet');
      expect(text).not.toContain(trenches.graduationEvidence.operation);
      // One compact note says what is missing instead.
      const notes = Array.from(container.querySelectorAll('[role="note"]'));
      expect(notes).toHaveLength(1);
      expect(notes[0].textContent).toMatch(/graduat/i);
      expect(notes[0].querySelector('h2,h3,button,svg')).toBeNull();
      // Only served change windows can be chosen: no 1M or 30M window that can only show a dash.
      const windows = Array.from(container.querySelectorAll('[role="radio"]')).map(radio => radio.textContent);
      expect(windows).toEqual(['5m', '1h', '6h', '24h']);
      const changes = { '5m': { value: 1, reason: null }, '1h': { value: 2, reason: null }, '6h': { value: 3, reason: null }, '24h': { value: 4, reason: null } };
      for (const option of trenches.trenchTimeframes) expect(trenches.windowChange({ changes } as never, option.value).value).not.toBeNull();
    } finally {
      act(() => root.unmount());
      queryClient.clear();
      container.remove();
    }
  });
});
