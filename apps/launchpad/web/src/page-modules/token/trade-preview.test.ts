import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type { Trade } from './market-presentation';
import { parsePreview, pendingRows, tradePreviewChartEnabled, tradePreviewEnabled, tradePreviewListsEnabled, tradePreviewStatsEnabled, useTradePreview, useTradePreviewLists } from './trade-preview';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const pool = '0x' + '1'.repeat(40);
const frame = { Pool: pool, Hash: '0x' + '2'.repeat(64), Sender: pool, Side: 'buy',
  Token: '123', Quote: '456', PriceWad: '10000000000000', Seq: '41', Height: '6', Index: '2', Ord: '1', LogIndex: '7' };

test('a committed log replaces only its matching provisional row', () => {
  const rows = parsePreview(pool, JSON.stringify([frame, { ...frame, Ord: '2', LogIndex: '8' }]));
  const committed = [{ position: rows[0].position }] as Trade[];
  expect(pendingRows(rows, committed)).toEqual([rows[1]]);
  expect(pendingRows([], committed)).toEqual([]);
  expect(rows[1].sequence).toBe('41');
});

test('refuse foreign pools or invalid amounts', () => {
  expect(() => parsePreview('other', JSON.stringify([frame]))).toThrow();
  expect(() => parsePreview(pool, JSON.stringify([{ ...frame, Token: '0' }]))).toThrow();
});

test('off unless the build flag or this session asks for it', () => {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW', undefined);
  expect(tradePreviewEnabled()).toBe(false);
  const items = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => items.get(key) ?? null } });
  expect(tradePreviewEnabled()).toBe(false);
  items.set('trade-preview', '1');
  expect(tradePreviewEnabled()).toBe(true);
  items.clear();
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW', '1');
  expect(tradePreviewEnabled()).toBe(true);
});

test('list preview flag uses its own session key', () => {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_LISTS', undefined);
  const items = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => items.get(key) ?? null } });
  expect(tradePreviewListsEnabled()).toBe(false);
  items.set('trade-preview-lists', '1');
  expect(tradePreviewListsEnabled()).toBe(true);
});

test('chart previews have an independent build and session flag', () => {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_CHART', undefined);
  const items = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => items.get(key) ?? null } });
  expect(tradePreviewChartEnabled()).toBe(false);
  items.set('trade-preview-chart', '1');
  expect(tradePreviewChartEnabled()).toBe(true);
  items.clear();
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_CHART', '1');
  expect(tradePreviewChartEnabled()).toBe(true);
});

test('stats previews have an independent build and session flag', () => {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_STATS', undefined);
  const items = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => items.get(key) ?? null } });
  expect(tradePreviewStatsEnabled()).toBe(false);
  items.set('trade-preview-stats', '1');
  expect(tradePreviewStatsEnabled()).toBe(true);
  items.clear();
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_STATS', '1');
  expect(tradePreviewStatsEnabled()).toBe(true);
});

test('two list hooks share one multi-pool stream', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  class Source {
    static all: Source[] = [];
    onmessage?: (event: { data: string }) => void;
    constructor(public url: string) { Source.all.push(this); }
    close() {}
  }
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  Object.defineProperty(dom.window.document, 'hidden', { value: false });
  vi.stubGlobal('EventSource', Source);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_LISTS', '1');
  vi.useFakeTimers();
  const other = '0x' + '3'.repeat(40);
  let first = 0, second = 0;
  function Rows() {
    first = useTradePreviewLists([pool], true).get(pool)?.length ?? 0;
    second = useTradePreviewLists([other], true).get(other)?.length ?? 0;
    return null;
  }
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => root.render(createElement(Rows)));
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(Source.all).toHaveLength(1);
  expect(Source.all[0].url).toContain('pools=');
  await act(async () => Source.all[0].onmessage?.({ data: JSON.stringify([{ ...frame, Pool: pool }, { ...frame, Pool: other, Hash: '0x' + '4'.repeat(64) }]) }));
  expect(first).toBe(1);
  expect(second).toBe(1);
  await act(async () => root.unmount());
  await act(async () => { vi.advanceTimersByTime(1000); });
});

test('a refused stream is asked for again, a dropped one is left to the browser', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  class Source {
    static CLOSED = 2;
    static all: Source[] = [];
    readyState = 1;
    onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor() { Source.all.push(this); }
    close() { this.readyState = 2; }
  }
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('EventSource', Source);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW', '1');
  vi.useFakeTimers();
  Object.defineProperty(dom.window.document, 'hidden', { value: false });
  let shown = 0;
  const none: Trade[] = [];
  function Rows() { shown = useTradePreview(pool, true, none).previews.length; return null; }
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => root.render(createElement(Rows)));
  const fail = (source: Source, state: number) => act(async () => { source.readyState = state; source.onerror?.(); });
  const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  await act(async () => Source.all[0].onmessage?.({ data: JSON.stringify([frame]) }));
  expect(shown).toBe(1);
  await fail(Source.all[0], 0);
  expect(shown).toBe(0);
  await pass(20_000);
  expect(Source.all).toHaveLength(1);
  await fail(Source.all[0], 2);
  await pass(9_000);
  expect(Source.all).toHaveLength(1);
  await pass(6_000);
  expect(Source.all).toHaveLength(2);
  await act(async () => Source.all[1].onmessage?.({ data: JSON.stringify([frame]) }));
  expect(shown).toBe(1);
  await fail(Source.all[1], 2);
  await act(async () => root.unmount());
  await pass(20_000);
  expect(Source.all).toHaveLength(2);
});

test('rank reorders keep the stream and duplicate payloads do not render', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  class Source {
    static all: Source[] = [];
    static closes = 0;
    onmessage?: (event: { data: string }) => void;
    constructor(public url: string) { Source.all.push(this); }
    close() { Source.closes += 1; }
  }
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('EventSource', Source);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_LISTS', '1');
  vi.useFakeTimers();
  Object.defineProperty(dom.window.document, 'hidden', { value: false });
  const other = '0x' + '3'.repeat(40);
  let renders = 0;
  let current = [pool, other];
  function Rows() { renders += 1; useTradePreviewLists(current, true); return null; }
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => root.render(createElement(Rows)));
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(Source.all).toHaveLength(1);
  const payload = JSON.stringify([{ ...frame, Pool: pool }]);
  await act(async () => Source.all[0].onmessage?.({ data: payload }));
  const afterFirst = renders;
  await act(async () => Source.all[0].onmessage?.({ data: payload }));
  expect(renders).toBe(afterFirst);
  current = [other, pool];
  await act(async () => root.render(createElement(Rows)));
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(Source.all).toHaveLength(1);
  expect(Source.closes).toBe(0);
  await act(async () => root.unmount());
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(Source.closes).toBe(1);
});

test('an empty clear is silent when the hub is already empty and expiry survives a stream change', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  class Source {
    static all: Source[] = [];
    readyState = 1;
    onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor(public url: string) { Source.all.push(this); }
    close() { this.readyState = 2; }
  }
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('EventSource', Source);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_LISTS', '1');
  vi.useFakeTimers();
  Object.defineProperty(dom.window.document, 'hidden', { value: false });
  let renders = 0;
  let current = [pool];
  function Rows() { renders += 1; useTradePreviewLists(current, true); return null; }
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => root.render(createElement(Rows)));
  await act(async () => { vi.advanceTimersByTime(1000); });
  const baseline = renders;
  await act(async () => Source.all[0].onmessage?.({ data: '[]' }));
  expect(renders).toBe(baseline);
  await act(async () => Source.all[0].onmessage?.({ data: JSON.stringify([frame]) }));
  current = [pool, '0x' + '3'.repeat(40)];
  await act(async () => root.render(createElement(Rows)));
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(Source.all).toHaveLength(2);
  await act(async () => { vi.advanceTimersByTime(3000); });
  // The row from the old stream expires four seconds after its last message.
  expect(renders).toBeGreaterThan(baseline);
  await act(async () => root.unmount());
});
