import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { decodeV2Contract } from '@kindle/sdk';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { PoolSnapshot, PoolStats } from '@/core/market/pool-resolver';
import { closeAuthModal } from '@/shell/auth-modal-store';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

const detail = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body).data;
// The recorded row of a coin on the curve: 1B supply at 6 decimals, the pool holding everything not yet bought.
const stats: PoolStats = { ...detail.stats };
const tokenDecimals = 6;
const availableRaw = BigInt(stats.totalSupplyRaw!) - BigInt(stats.circulatingSupplyRaw!);

const state = vi.hoisted(() => ({ panel: {} as Record<string, unknown>, snapshot: null as unknown }));

vi.mock('./use-trade-panel', () => ({ useTradePanel: () => state.panel }));
vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ data: state.snapshot, isPending: false, isError: false }) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({ data: null }) }));

// Imported once, before any test's clock starts: a cold import of the panel can take seconds on a loaded machine.
const { default: TradePanel } = await import('./trade-panel');

const snapshot: PoolSnapshot = {
  pool: { chainId: '125', poolAddress: detail.pool.poolAddress, tokenAddress: detail.pool.tokenAddress },
  token: { ...detail.token, symbol: 'LTEST', decimals: tokenDecimals },
  metadata: null,
  stats,
  creator: detail.pool.creator,
  createdAt: '2026-10-13T00:00:00.000Z',
  generatedAt: '2026-10-13T00:00:00.000Z',
  resolvedBy: 'detail',
  unavailable: { stats: null, metadata: null, registry: null },
};

function panel(amount: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const noop = () => {};
  return {
    isBuy: true, amount, setAmount: noop, switchMode: noop, tokenAddress: detail.pool.tokenAddress,
    inputDecimals: 6, tokenDecimals, usdlDecimals: 6, hasAmount: amount !== '', amountError: undefined,
    walletConnected: false, isConnected: false, signedIn: false, wrongNetwork: false, deploymentUnavailable: true,
    insufficientBalance: false, deployment: null, slippageBps: 100, setSlippageBps: noop, usdlBalance: null, tokenBalance: null,
    restrictions: [], journey: null, journeyState: { attempts: [] }, mintState: { kind: 'idle' }, feePercent: null, feeAmt: null,
    toastData: null, showHighImpact: false, quote: undefined, staleQuote: undefined, priceMoved: false, approvalError: undefined,
    canShare: false, address: undefined, pnlSnapshotId: null, minOut: null, quoteAge: null, needsApproval: false,
    handleMax: noop, handleSellPct: noop, retryQuote: noop, refreshBalances: noop,
    ...overrides,
  };
}

async function render(amount: string, overrides: Record<string, unknown> = {}) {
  state.panel = panel(amount, overrides);
  state.snapshot = snapshot;
  const dom = new JSDOM(renderToStaticMarkup(<TradePanel poolAddress={detail.pool.poolAddress} />));
  const input = dom.window.document.querySelector('input');
  const hintId = input?.getAttribute('aria-describedby')?.split(' ').map(id => dom.window.document.getElementById(id)).find(node => node && node.getAttribute('role') !== 'alert');
  return { document: dom.window.document, hint: hintId?.textContent ?? null };
}

const SUFFIX: Record<string, bigint> = { K: 10n ** 3n, M: 10n ** 6n, B: 10n ** 9n, T: 10n ** 12n };

/** The hint's coin amount in raw units (6 decimals), read the way a visitor reads it. */
function hintedTokensRaw(hint: string): bigint {
  const match = /^≈ ([\d,]+)(?:\.(\d+))?([KMBT]?) LTEST$/.exec(hint);
  expect(match, hint).not.toBeNull();
  const [, whole, fraction = '', suffix] = match!;
  const scaled = BigInt(whole.replaceAll(',', '') + fraction) * 10n ** 6n * (SUFFIX[suffix] ?? 1n);
  return scaled / 10n ** BigInt(fraction.length);
}

// The first render also loads what the renderer and the document parser load lazily; that happens here too, not
// inside a test.
beforeAll(async () => { await render('25'); });

// The module graph is shared by every test, so what one test leaves behind is reset here: the panel and pool the
// mocked hooks answer with, and the sign-in modal store, the one module-level store the panel writes to.
beforeEach(() => {
  state.panel = {};
  state.snapshot = null;
  closeAuthModal();
});

async function buyQuoteNeverExceedsAvailableSupply() {
  for (const amount of ['99999999999', '1000000', '25']) {
    const { hint } = await render(amount);
    expect(hint, amount).not.toBeNull();
    const out = hintedTokensRaw(hint!);
    expect(out > 0n, amount).toBe(true);
    expect(out <= availableRaw, `${hint} is more than the ${availableRaw} raw coins left in the pool`).toBe(true);
  }
  // Along the curve, the largest purchase buys almost all of what is left, and twice the money never buys twice the coins.
  const huge = hintedTokensRaw((await render('99999999999')).hint!);
  expect(huge * 100n >= availableRaw * 99n).toBe(true);
  const small = hintedTokensRaw((await render('5000')).hint!);
  const double = hintedTokensRaw((await render('10000')).hint!);
  expect(double < small * 2n).toBe(true);
}
test(buyQuoteNeverExceedsAvailableSupply.name, buyQuoteNeverExceedsAvailableSupply);

async function buyQuoteIsFormatted() {
  for (const amount of ['99999999999', '25', '0.5']) {
    const { hint } = await render(amount);
    // Grouped or compact, at most four decimals, never a long run of raw digits.
    expect(hint, amount).toMatch(/^≈ (\d{1,3}(,\d{3})*|\d{1,3})(\.\d{1,4})?[KMBT]? LTEST$/);
  }
  expect((await render('99999999999')).hint).toBe('≈ 995.19M LTEST');
}
test(buyQuoteIsFormatted.name, buyQuoteIsFormatted);

async function estimateHiddenWhileAmountInvalid() {
  // The same panel shows the estimate for an amount it accepts.
  expect((await render('0.000001')).hint).toMatch(/^≈ .+ LTEST$/);
  for (const amountError of ['excess_precision', 'invalid_decimal', 'too_long']) {
    const { document, hint } = await render('0.0000001', { amountError, hasAmount: false });
    expect(document.querySelector('[role="alert"]')?.textContent, amountError).toBeTruthy();
    expect(hint, amountError).toBeNull();
    expect(document.body.textContent).not.toContain('≈');
  }
}
test(estimateHiddenWhileAmountInvalid.name, estimateHiddenWhileAmountInvalid);
