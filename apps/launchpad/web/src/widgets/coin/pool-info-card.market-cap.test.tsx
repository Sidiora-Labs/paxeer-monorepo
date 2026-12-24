import { chartFormatter, chartQuote } from '../trading/chart-quote';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { decodeV2Contract } from '@kindle/sdk';
import { expect, test, vi } from 'vitest';
import type { PoolSnapshot, PoolStats } from '@/core/market/pool-resolver';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { formatCompactUsd } from '@/utils/format';

const detail = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body).data;
// A coin on the curve as the visitor saw it: the pool still holds almost every coin, so the circulating valuation is
// close to the USDL in the pool while price x total supply is about $10K.
const stats: PoolStats = { ...detail.stats, spotPriceWad: '10010000000000', totalSupplyValuationUsdlRaw: '10010000000', circulatingMarketCapUsdlRaw: '3990000', realUsdlBalanceRaw: '3990000' };
const snapshot: PoolSnapshot = {
  pool: { chainId: '125', poolAddress: detail.pool.poolAddress, tokenAddress: detail.pool.tokenAddress },
  token: detail.token,
  metadata: null,
  stats,
  creator: detail.pool.creator,
  createdAt: '2026-10-13T00:00:00.000Z',
  generatedAt: '2026-10-13T00:00:00.000Z',
  resolvedBy: 'detail',
  unavailable: { stats: null, metadata: null, registry: null },
};

vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ data: snapshot, isPending: false, isError: false, refetch: () => {} }) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({ data: null }) }));
vi.mock('@/hooks/ui/use-watchlist', () => ({ useWatchlist: () => ({ check: () => false, toggle: () => {} }) }));
vi.mock('@/widgets/social/report-menu', () => ({ ReportMenu: () => null }));
vi.mock('@/core/market/use-all-time-high', () => ({ useAllTimeHigh: () => ({ covered: false, data: undefined, isPending: false }) }));

const { default: TokenHeader } = await import('./token-header');
const { default: PoolInfoCard } = await import('./pool-info-card');

function fragment(markup: string) {
  return new JSDOM(markup).window.document;
}

function row(card: Document, label: string) {
  const term = Array.from(card.querySelectorAll('dt')).find(node => node.textContent === label);
  return term?.nextElementSibling?.textContent ?? null;
}

function marketCapFiguresAgree() {
  const header = fragment(renderToStaticMarkup(<TokenHeader poolAddress={detail.pool.poolAddress} liveStats={stats} livePrice={null} now={Date.parse('2026-10-14T00:00:00Z')} />));
  const card = fragment(renderToStaticMarkup(<PoolInfoCard poolAddress={detail.pool.poolAddress} liveStats={stats} />));
  const headline = header.querySelector('[data-headline="mcap"]')?.textContent;
  expect(headline).toBe('$10.01K');
  // The figure the header calls market cap is the figure the pool card calls market cap.
  expect(row(card, 'Market cap')).toBe(headline);
  const legend = (mode: 'price' | 'mcap') => {
    const quote = chartQuote(stats, mode)!;
    const formatter = chartFormatter(mode, () => quote);
    return fragment(renderToStaticMarkup(<span>{formatter.format(quote.value)}</span>)).body.textContent;
  };
  expect(legend('mcap')).toBe(headline);
  expect(legend('price')).toBe('$0.0₄1001');
  expect(header.querySelector('[data-figure="price"] dd')?.textContent).toBe(legend('price'));
  expect(row(card, 'Price')).toBe(legend('price'));
  // The circulating figure stays, and the card says what separates the two.
  expect(row(card, 'Circulating market cap')).toBe('$3.99');
  const note = card.querySelector('[data-market-cap-note]')?.textContent ?? '';
  expect(note).toMatch(/market cap/i);
  expect(note).toMatch(/total supply/i);
  expect(note).toMatch(/circulating market cap/i);
  expect(note).toMatch(/pool/i);
}
test(marketCapFiguresAgree.name, marketCapFiguresAgree);

test('preview market cap uses the same raw supply valuation as served stats', () => {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_CHART', '1');
  const previewPrice = '20020000000000';
  const expectedRaw = String(BigInt(previewPrice) * BigInt(detail.token.totalSupplyRaw!) / (10n ** BigInt(12 + detail.token.decimals!)));
  const header = fragment(renderToStaticMarkup(<TokenHeader poolAddress={detail.pool.poolAddress} liveStats={stats} livePrice={null} previewPrice={previewPrice} now={Date.now()} />));
  expect(header.querySelector('[data-headline="mcap"]')?.textContent)
    .toBe(formatCompactUsd(expectedRaw, { raw: true, compact: true }));
});
