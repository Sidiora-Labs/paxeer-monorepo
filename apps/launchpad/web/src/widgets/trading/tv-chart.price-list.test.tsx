import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ChartAccessibleView } from './udf-datafeed';
import * as chart from './tv-chart';

const view: ChartAccessibleView = {
  rows: [{
    start: '2026-12-11T14:05:00.000Z',
    interval: '5m',
    revision: '3',
    open: '2357687/242382444514',
    high: '0.0000101',
    low: '2357687/242382444514',
    close: '0.0000101',
    volumeUsdl: '147.278912',
    volumeTokenRaw: '14580000000',
  }],
  markers: [{
    id: 'fill-1',
    time: Date.parse('2026-12-11T14:06:31.000Z') / 1000,
    candleStart: '2026-12-11T14:05:00.000Z',
    interval: '5m',
    side: 'buy',
    tokenAmountRaw: '14580000000',
    usdlAmountRaw: '147278912',
    executionPrice: '2357687/242382444514',
    transactionHash: '0xf5f9ed1136e71f03ffd44ae7f80ee192998b80fccd96ad3f75824fa9ef3c2845',
    actor: '0x0f92fdd087c96dd3413ef98646b94d0d986192fa',
    actorBasis: 'sender',
  }],
  annotationState: 'partial',
  annotationReason: 'Only fills with canonical timestamp and execution-price provenance are annotated',
};

function renderList(current: ChartAccessibleView = view) {
  const PriceList = (chart as Record<string, unknown>).ChartPriceList as ((props: { view: ChartAccessibleView; timeframe: string }) => React.ReactElement) | undefined;
  expect(PriceList, 'the price list renders on its own').toBeTypeOf('function');
  const List = PriceList!;
  return new JSDOM(renderToStaticMarkup(<List view={current} timeframe="5m" />)).window.document;
}

function cells(document: Document, region: string) {
  const table = document.querySelector(`[aria-label="${region}"] table`)!;
  const headers = Array.from(table.querySelectorAll('thead th')).map(node => node.textContent ?? '');
  const values = Array.from(table.querySelectorAll('tbody tr')[0].children).map(node => node.textContent ?? '');
  return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
}

function priceListShowsDecimalsAndTimes() {
  const document = renderList();
  const prices = cells(document, 'Prices and volume');
  for (const label of ['Open', 'Low']) expect(prices[label], label).toBe('$0.0₅9727');
  for (const label of ['High', 'Close']) expect(prices[label], label).toBe('$0.0₄101');
  expect(prices['Volume ($)']).toBe('$147.28');
  expect(prices.Time).toBe('2026-12-11 14:05');
  expect(document.querySelector('[aria-label="Prices and volume"] time')?.getAttribute('dateTime')).toBe('2026-12-11T14:05:00.000Z');
  const trades = cells(document, 'Trades on the chart');
  expect(trades.Price).toBe('$0.0₅9727');
  expect(trades.Date).toBe('2026-12-11 14:06:31');
  for (const text of [...Object.values(prices), ...Object.values(trades)]) {
    expect(text).not.toMatch(/\d\/\d/);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  }
  // A finished read that annotates only some trades is not a load in progress.
  const status = document.querySelector('[role="status"]')?.textContent ?? '';
  expect(status).not.toMatch(/loading/i);
  expect(renderList({ ...view, annotationState: 'complete', annotationReason: null }).querySelector('[role="status"]')?.textContent).toBe('Trade markers are up to date.');
  expect(renderList({ ...view, annotationState: 'unavailable' }).querySelector('[role="status"]')?.textContent).toMatch(/loading/i);
}
test(priceListShowsDecimalsAndTimes.name, priceListShowsDecimalsAndTimes);

function priceListHeadersDoNotBreak() {
  const document = renderList();
  const headers = Array.from(document.querySelectorAll('thead th'));
  expect(headers.length).toBe(16);
  for (const header of headers) expect(header.className.split(/\s+/), header.textContent ?? '').toContain('whitespace-nowrap');
}
test(priceListHeadersDoNotBreak.name, priceListHeadersDoNotBreak);
