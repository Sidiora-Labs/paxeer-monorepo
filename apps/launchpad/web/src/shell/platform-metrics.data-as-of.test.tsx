import React, { act } from 'react';
import { createRequire } from 'node:module';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { dataAsOfTime } from '@/core/market/platform-metrics';

// Browser globals from a jsdom window on the node environment (recipe of trending-quality-notice.test.tsx), so
// the recorded fixtures keep reading their files through node's URL.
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

type PlatformResponse = V2ContractTypes['PlatformResponse'];
const recorded = v2Reads.responses.platform24h.body as PlatformResponse;
const sourceTime = '2026-10-12T15:00:00.000Z';
const watermark: V2ContractTypes['Watermark'] = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '4200', integrity: 'healthy', observedAt: sourceTime };
let envelope: PlatformResponse = recorded;

vi.mock('@/core/market/operations', () => ({ useOperations: () => ({ call: async () => envelope }) }));
vi.mock('@/hooks/market/use-stream-refetch', () => ({ useRefetchOnAnyEvent: () => {} }));

const { default: PlatformMetricsFooter } = await import('./platform-metrics');

afterAll(() => dom.window.close());
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
afterEach(() => { document.body.innerHTML = ''; });

async function renderFooter(next: PlatformResponse): Promise<HTMLElement> {
  envelope = next;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><PlatformMetricsFooter /></QueryClientProvider>); });
  const deadline = Date.now() + 4000;
  while (container.querySelector('[aria-busy="true"]') || !container.querySelector('dl')) {
    if (Date.now() > deadline) throw new Error('Footer figures did not load');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  return container;
}

const figure = (container: HTMLElement, label: string) => Array.from(container.querySelectorAll('dl > div')).find(item => item.querySelector('dt')?.textContent === label)?.querySelector('dd') ?? null;

async function footerStaleShowsDataAsOf() {
  const container = await renderFooter({ ...recorded, quality: 'stale', watermark, generatedAt: sourceTime });
  const asOf = container.querySelector('[data-as-of]');
  expect(asOf?.querySelector('dt')?.textContent).toBe('Data as of');
  expect(asOf?.querySelector('dd')?.textContent).toBe(dataAsOfTime(sourceTime));
  expect(asOf?.querySelector('time')?.getAttribute('dateTime')).toBe(sourceTime);
  // The 24h figures are no longer shown as plain current values.
  for (const label of ['24h volume', '24h trades', '24h traders', 'New today']) {
    const value = figure(container, label);
    expect(value?.getAttribute('data-stale')).toBe('');
    expect(value?.className).not.toContain('font-bold');
    expect(value?.getAttribute('title')).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
  }
  expect(figure(container, '24h volume')?.textContent).toBe('$147.28');
  // No new bar or banner: the notice sits in the figures row.
  expect(container.querySelectorAll('[role="alert"], [data-notice-bar]')).toHaveLength(0);
  expect(asOf?.parentElement?.tagName).toBe('DL');
}

async function footerStaleWithoutWatermarkUsesGeneratedAt() {
  const container = await renderFooter({ ...recorded, quality: 'stale', watermark: null, generatedAt: sourceTime });
  expect(container.querySelector('[data-as-of] dt')?.textContent).toBe('Data as of');
  expect(container.querySelector('[data-as-of] time')?.getAttribute('dateTime')).toBe(sourceTime);
  expect(container.querySelector('[data-as-of] dd')?.textContent).toBe(dataAsOfTime(sourceTime));
}

async function footerCurrentShowsPlainFigures() {
  for (const quality of ['partial', 'complete'] as const) {
    const container = await renderFooter({ ...recorded, quality, watermark });
    expect(container.querySelector('[data-as-of]')).toBeNull();
    expect(container.textContent).not.toContain('Data as of');
    const volume = figure(container, '24h volume');
    expect(volume?.textContent).toBe('$147.28');
    expect(volume?.className).toContain('font-bold');
    expect(volume?.hasAttribute('data-stale')).toBe(false);
    document.body.innerHTML = '';
  }
}

test(footerStaleShowsDataAsOf.name, footerStaleShowsDataAsOf);
test(footerStaleWithoutWatermarkUsesGeneratedAt.name, footerStaleWithoutWatermarkUsesGeneratedAt);
test(footerCurrentShowsPlainFigures.name, footerCurrentShowsPlainFigures);
