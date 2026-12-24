import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type { Trade } from './market-presentation';
import { parsePreview, pendingRows, tradePreviewEnabled, useTradePreview } from './trade-preview';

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
  function Rows() { shown = useTradePreview(pool, true, none).length; return null; }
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
