import { afterEach, expect, test, vi } from 'vitest';
import type { Trade } from './market-presentation';
import { parsePreview, pendingRows, tradePreviewEnabled } from './trade-preview';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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
