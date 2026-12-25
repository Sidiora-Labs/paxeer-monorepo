// early trades on the holders list: several pages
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

const two = (more: { h1?: string; h2?: string; cursor?: string | null; coverage?: string } = {}) => [
  page(more.h1 ?? '100', [[pool, '900'], [w(1), '60']], { cursor: 'n' }),
  page(more.h2 ?? '100', [[w(2), '40']], { cursor: more.cursor ?? null, coverage: more.coverage ?? 'complete' })];
const wallets = (pages: readonly HoldersPage[]) => pages.flatMap(p => p.rows.map(r => r.wallet));

test('k1 a buyer on page 1 never gets a second row on the last page', () => {
  const out = projectHolderPages(two(), [trade(101, w(1), 'buy', '10')], pool);
  expect(wallets(out.pages).filter(x => x === w(1))).toHaveLength(1);
  expect(held(out.pages)).toEqual({ [pool]: '890', [w(1)]: '70', [w(2)]: '40' });
  expect([out.added, out.removed]).toEqual([0, 0]);
});
test('k2 a new buyer gets one row when all pages are loaded and the last one is complete', () => {
  const out = projectHolderPages(two(), [trade(101, w(3), 'buy', '10')], pool);
  expect(wallets(out.pages).filter(x => x === w(3))).toHaveLength(1);
  expect(held(out.pages)).toEqual({ [pool]: '890', [w(1)]: '60', [w(2)]: '40', [w(3)]: '10' });
  expect([out.added, out.removed]).toEqual([1, 0]);
});
test('k3 a seller on page 2 and the curve on page 1 move together', () => {
  const out = projectHolderPages(two(), [trade(101, w(2), 'sell', '15')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '915', [w(1)]: '60', [w(2)]: '25' });
});
test('k4 a sale above the balance on page 2 leaves the curve on page 1 alone', () => {
  expect(held(projectHolderPages(two(), [trade(101, w(2), 'sell', '41')], pool).pages)).toEqual(held(two()));
});
test('k5 an unknown seller or buyer still moves the curve while more pages exist', () => {
  const more = two({ cursor: 'm' });
  const sale = projectHolderPages(more, [trade(101, w(9), 'sell', '5')], pool);
  expect(held(sale.pages)).toEqual({ [pool]: '905', [w(1)]: '60', [w(2)]: '40' });
  const buy = projectHolderPages(more, [trade(101, w(9), 'buy', '5')], pool);
  expect(held(buy.pages)).toEqual({ [pool]: '895', [w(1)]: '60', [w(2)]: '40' });
  expect([buy.added, buy.removed]).toEqual([0, 0]);
});
test('k6 a full sale on page 2 removes the row there and nothing else', () => {
  const out = projectHolderPages(two(), [trade(101, w(2), 'sell', '40')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '940', [w(1)]: '60' });
  expect([out.added, out.removed]).toEqual([0, 1]);
});
test('k7 the last page already holds the new buyer, the first answer is older: one row', () => {
  const pages = [page('100', [[pool, '900'], [w(1), '60']], { cursor: 'n' }), page('101', [[w(3), '10'], [w(2), '40']])];
  const out = projectHolderPages(pages, [trade(101, w(3), 'buy', '10')], pool);
  expect(held(out.pages)).toEqual({ [pool]: '890', [w(1)]: '60', [w(3)]: '10', [w(2)]: '40' });
  expect(wallets(out.pages).filter(x => x === w(3))).toHaveLength(1);
});
test('k8 a wallet written in capitals is the same wallet', () => {
  const upper = '0xABCDEF' + '0'.repeat(34), lower = upper.toLowerCase();
  const out = projectHolderPages([page('100', [[pool, '900'], [lower, '60']])], [trade(101, upper.replace('0X', '0x'), 'buy', '10')], pool);
  expect(out.pages[0]!.rows).toHaveLength(2);
  expect(held(out.pages)[lower]).toBe('70');
});
test('k9 two buys of one new wallet in one block add up in one row', () => {
  const out = projectHolderPages(two(), [trade(101, w(3), 'buy', '10', 501), trade(101, w(3), 'buy', '7', 502)], pool);
  expect(wallets(out.pages).filter(x => x === w(3))).toHaveLength(1);
  expect(held(out.pages)[w(3)]).toBe('17');
  expect(held(out.pages)[pool]).toBe('883');
});
