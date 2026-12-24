// early trades on the holders list: each page against its own block
import { expect, test } from 'vitest';
import type { HoldersPage } from './use-holders';
import type { Preview } from '@/page-modules/token/trade-preview';
import { projectHolderPages } from './holders-early';

const pool = '0xf75c73290060c73a321e7ec6b18c070fcf02fb55';
const w = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const supply = '1000000000000000';
type Row = [string, string];
function page(height: string, rows: Row[], options: { cursor?: string | null; coverage?: string; legacy?: HoldersPage['legacyShare'] } = {}): HoldersPage {
  const items = rows.map(([wallet, balanceRaw]) => ({ wallet, balanceRaw, share: { numerator: balanceRaw, denominator: supply } }));
  return { rows: items, canonical: null, legacyShare: options.legacy ?? null, legacySource: null, nextCursor: options.cursor ?? null,
    response: { data: { items, coverage: options.coverage ?? 'complete' }, watermark: { height, chainId: '125' }, revision: height, nextCursor: options.cursor ?? null } } as unknown as HoldersPage;
}
function trade(height: number, sender: string, side: 'buy' | 'sell', amount: string, sequence = height): Preview {
  return { provisional: true, sequence: String(sequence), priceWad: '1', ordinal: '0', globalIndex: '', poolAddress: pool, sender, side, tokenAmountRaw: amount, usdlAmountRaw: '1', recipient: null, recipientAttribution: 'unavailable',
    position: { chainId: '125', transactionHash: `0x${sequence.toString(16).padStart(64, '0')}`, height: String(height), transactionIndex: '0', logIndex: '0' } };
}
const held = (pages: readonly HoldersPage[]) => Object.fromEntries(pages.flatMap(p => p.rows.map(r => [r.wallet, r.balanceRaw])));
const base = () => [page('100', [[pool, '900'], [w(1), '60'], [w(2), '40']])];

test('h1 a buy moves the buyer and the curve, share included', () => {
  const out = projectHolderPages(base(), [trade(101, w(1), 'buy', '10')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '890', [w(1)]: '70', [w(2)]: '40' });
  expect(out.pages[0]!.rows.find(r => r.wallet === w(1))!.share).toEqual({ numerator: '70', denominator: supply });
  expect([out.added, out.removed]).toEqual([0, 0]);
});
test('h2 a new wallet gets a row, a full sale removes one', () => {
  const out = projectHolderPages(base(), [trade(101, w(3), 'buy', '10'), trade(102, w(2), 'sell', '40')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '930', [w(1)]: '60', [w(3)]: '10' });
  expect([out.added, out.removed]).toEqual([1, 1]);
});
test('h3 a trade the answer already holds is not counted again', () => {
  expect(held(projectHolderPages(base(), [trade(100, w(1), 'buy', '10'), trade(99, w(1), 'buy', '10')], pool).pages)).toEqual(held(base()));
});
test('h4 the same trade given twice counts once', () => {
  const row = trade(101, w(1), 'buy', '10');
  expect(held(projectHolderPages(base(), [row, { ...row, globalIndex: '7', position: { ...row.position, logIndex: '7' } }], pool).pages)[w(1)]).toBe('70');
});
test('h5 an unknown balance is never made up', () => {
  const more = [page('100', [[pool, '900'], [w(1), '60']], { cursor: 'next' })];
  const out = projectHolderPages(more, [trade(101, w(9), 'buy', '10')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '890', [w(1)]: '60' });
  expect(out.added).toBe(0);
  const partial = projectHolderPages([page('100', [[pool, '900']], { coverage: 'partial' })], [trade(101, w(9), 'buy', '10')], pool);
  expect(held(partial.pages)[w(9)]).toBeUndefined();
});
test('h6 a trade that would go below zero changes nothing at all', () => {
  expect(held(projectHolderPages(base(), [trade(101, w(2), 'sell', '41')], pool).pages)).toEqual(held(base()));
  expect(held(projectHolderPages(base(), [trade(101, w(2), 'buy', '901')], pool).pages)).toEqual(held(base()));
});
test('h7 buy then full sale of a new wallet leaves no row and no count', () => {
  const out = projectHolderPages(base(), [trade(102, w(3), 'sell', '10'), trade(101, w(3), 'buy', '10')], pool);
  expect(held(out.pages)).toEqual(held(base()));
  expect([out.added, out.removed]).toEqual([0, 0]);
});
test('h8 each page is measured by its own height', () => {
  const two = [page('100', [[pool, '900'], [w(1), '60']], { cursor: 'n' }), page('101', [[w(2), '50']])];
  expect(held(projectHolderPages(two, [trade(101, w(2), 'buy', '10')], pool).pages)[w(2)]).toBe('50');
});
test('h9 nothing to add returns the very same pages; the input is never changed', () => {
  const pages = base(); const copy = JSON.stringify(pages);
  expect(projectHolderPages(pages, [], pool).pages).toBe(pages);
  projectHolderPages(pages, [trade(101, w(1), 'buy', '10')], pool);
  expect(JSON.stringify(pages)).toBe(copy);
});
test('h10 without an answer that names its height nothing is projected', () => {
  const pages = [{ ...base()[0]!, response: null }];
  expect(projectHolderPages(pages, [trade(101, w(1), 'buy', '10')], pool).pages).toBe(pages);
});
