// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { TradeActionState, TradeSide } from './trade-panel-parts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const trade = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('./use-trade-panel', () => ({ useTradePanel: () => trade.current }));
vi.mock('@/core/market/use-pool-snapshot', () => ({
  usePoolSnapshot: () => ({
    data: {
      pool: { tokenAddress: '0x00000000000000000000000000000000000000c0' },
      token: { symbol: 'EMBR', decimals: 18, decimalsQuality: 'verified' },
      stats: null,
    },
  }),
}));
vi.mock('@/shell/auth-modal-store', () => ({ openAuthModal: vi.fn() }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({ data: { images: { logo: 'https://example.invalid/embr.png' } } }) }));

const { default: TradePanel } = await import('./trade-panel');
const {
  TradeSidePair,
  TradePreview,
  OrderSummary,
  AmountInput,
  ShareChips,
  BalanceLine,
  TradeMainAction,
  QuickAmounts,
  FeeLine,
  SHARE_PCTS,
} = await import('./trade-panel-parts');
const primitives = await import('@/ui/primitives');

const noop = () => {};
// The settings popover reads its offset from the surface tokens the app stylesheet defines.
document.documentElement.style.setProperty('--sl-space-2', '8px');

function fixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pnlSnapshotId: undefined, isBuy: true, tokenAddress: '0x00000000000000000000000000000000000000c0', tokenDecimals: 18,
    inputDecimals: 6, amount: '', setAmount: noop, handleMax: noop, handleSellPct: noop, usdlBalance: null, tokenBalance: null,
    amountError: undefined, hasAmount: false, walletConnected: false, wrongNetwork: false, switching: false, signedIn: false,
    deploymentUnavailable: false, insufficientBalance: false, approveConfirming: false, isPending: false, needsApproval: false,
    quoteUnavailable: false, quoteRequesting: false, balancesFresh: true, switchToPaxeer: noop, retryQuote: noop, handleTrade: noop,
    isConnected: false, minOut: undefined, quote: undefined, staleQuote: undefined, approvalError: undefined, switchError: null,
    balanceError: undefined, refreshBalances: noop, balanceTimestamp: undefined, priceMoved: false, staleQuoteCause: undefined,
    feePercent: null, slippageBps: 100, feeAmt: null, setSlippageBps: noop, deployment: null, switchMode: noop, quoteAge: null,
    restrictions: [], journey: null, journeyState: { attempts: [] }, address: undefined, canShare: false, mintState: { kind: 'idle' },
    handleSharePnl: noop, toastData: null, setToastData: noop, showHighImpact: false, confirmRisk: noop, setShowHighImpact: noop,
    approveUnlimited: false, setApproveUnlimited: noop, resetPnlMint: noop, selectPnlFields: noop, publishPnlCard: noop,
    refreshPnlCard: noop, revokePnlCard: noop,
    ...overrides,
  };
}

const SIGNED_IN = { walletConnected: true, isConnected: true, signedIn: true, address: '0x00000000000000000000000000000000000000a1', usdlBalance: 1_250_000_000n, tokenBalance: 4_000n * 10n ** 18n, balanceTimestamp: 1 };

let mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

function render(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(node); });
  mounted.push({ root, container });
  return container;
}

afterEach(() => {
  for (const { root, container } of mounted) { act(() => { root.unmount(); }); container.remove(); }
  mounted = [];
});

const classes = (element: Element | null) => (element?.getAttribute('class') ?? '').split(/\s+/);
const pieces = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>('[data-trade-piece]')).map(element => element.dataset.tradePiece);

describe('coin page trade panel', () => {
  test('tradeSidePairTintsTheChosenSide', () => {
    for (const side of ['buy', 'sell'] as TradeSide[]) {
      const container = render(<TradeSidePair side={side} onSwitch={noop} trailing={<button type="button" aria-label="settings" />} />);
      const group = container.querySelector('[role="radiogroup"][aria-label="Trade side"]')!;
      const [buy, sell] = Array.from(group.querySelectorAll<HTMLButtonElement>('button[role="radio"]'));
      expect([buy.textContent, sell.textContent]).toEqual(['Buy', 'Sell']);
      expect(classes(group)).toEqual(expect.arrayContaining(['grid', 'grid-cols-2', 'gap-2']));
      for (const button of [buy, sell]) expect(classes(button)).toEqual(expect.arrayContaining(['h-control-height-md', 'rounded-sm']));
      const [chosen, other] = side === 'buy' ? [buy, sell] : [sell, buy];
      expect(chosen.getAttribute('aria-checked')).toBe('true');
      expect(classes(chosen)).toEqual(expect.arrayContaining(side === 'buy' ? ['bg-accent-soft', 'text-accent'] : ['bg-danger-soft', 'text-danger']));
      expect(classes(chosen)).not.toContain('bg-accent');
      expect(classes(other)).toEqual(expect.arrayContaining(['bg-surface-2', 'text-text-muted']));
      // The settings control sits to the right, outside the pair.
      expect(group.querySelector('[aria-label="settings"]')).toBeNull();
      expect(group.nextElementSibling?.querySelector('[aria-label="settings"]')).not.toBeNull();
    }
  });

  test('amountFieldHoldsSignValueAndUnitChip', () => {
    const container = render(<AmountInput look="field" currencySign="$" amount="25" onChange={noop} inputDecimals={6} inputSymbol="USDL" onCycleUnit={noop} hint="≈ 1,234 EMBR" />);
    const field = container.querySelector<HTMLElement>('[data-amount-field]')!;
    expect(classes(field)).toEqual(expect.arrayContaining(['min-h-control-height-md', 'rounded-sm', 'border', 'border-surface-3']));
    const children = Array.from(field.children).filter(element => !element.classList.contains('sr-only'));
    expect(children.map(element => element.tagName)).toEqual(['SPAN', 'INPUT', 'BUTTON']);
    expect(children[0].textContent).toBe('$');
    expect(classes(children[0])).toContain('text-text-muted');
    expect(classes(children[2].querySelector('[data-unit-chip]'))).toEqual(expect.arrayContaining(['min-h-8', 'rounded-xs', 'bg-surface-3']));
    expect(children[2].getAttribute('aria-label')).toBe('Switch unit, currently USDL');
    // The estimate stays under the field.
    expect(field.nextElementSibling?.textContent).toBe('≈ 1,234 EMBR');
  });

  test('shareChipsAreThreeAndSubduedWithoutBalance', () => {
    expect([...SHARE_PCTS]).toEqual([25, 50, 100]);
    const withBalance = render(<ShareChips balance={1000n} decimals={0} amount="" unit="USDL" onSelect={noop} />);
    const group = withBalance.querySelector('[data-trade-piece="shares"]')!;
    const chips = Array.from(group.querySelectorAll<HTMLButtonElement>('button'));
    expect(chips.map(chip => chip.textContent)).toEqual(['25%', '50%', '100%']);
    expect(classes(group)).toEqual(expect.arrayContaining(['grid', 'grid-cols-3', 'gap-2']));
    for (const chip of chips) { expect(classes(chip)).toContain('h-8'); expect(chip.disabled).toBe(false); }
    for (const balance of [null, 0n]) {
      const empty = render(<ShareChips balance={balance} decimals={0} amount="" unit="USDL" onSelect={noop} />);
      expect(Array.from(empty.querySelectorAll<HTMLButtonElement>('[data-trade-piece="shares"] button')).every(chip => chip.disabled)).toBe(true);
    }
  });

  test('balanceLineCarriesMaxAtItsRight', () => {
    const container = render(<BalanceLine side="sell" available usdlBalance={null} tokenBalance={1500n} tokenDecimals={0} tokenSymbol="EMBR" tokenLogo={null} onMax={noop} />);
    const line = container.querySelector<HTMLElement>('[data-trade-piece="balance"]')!;
    expect(classes(line)).toContain('text-sm');
    expect(line.querySelector('[data-balance-value]')?.textContent).toContain('1,500');
    const max = line.lastElementChild as HTMLButtonElement;
    expect(max.tagName).toBe('BUTTON');
    expect(max.textContent).toBe('Max');
    expect(max.disabled).toBe(false);
    const signedOut = render(<BalanceLine side="buy" available={false} usdlBalance={null} tokenBalance={null} tokenDecimals={0} tokenSymbol="EMBR" tokenLogo={null} onMax={noop} />);
    expect((signedOut.querySelector('[data-trade-piece="balance"]')!.lastElementChild as HTMLButtonElement).disabled).toBe(true);
  });

  test.each(['buy', 'sell'] as const)('shows both balances on a %s', side => {
    const container = render(<BalanceLine side={side} available usdlBalance={41500000n} tokenBalance={5000n} tokenDecimals={2} tokenSymbol="RIG" tokenLogo={null} onMax={noop} />);
    const active = container.querySelector('[data-balance-value]')?.textContent;
    const other = container.querySelector('[data-other-balance]')?.textContent;
    expect(side === 'buy' ? active : other).toContain('41.50 USDL');
    expect(side === 'buy' ? other : active).toContain('50 RIG');
  });

  test('mainActionIsFilledWithTheSideColourInEveryState', () => {
    const states: TradeActionState[] = [
      { kind: 'connect' }, { kind: 'sign-in' }, { kind: 'enter-amount' }, { kind: 'insufficient', assetSymbol: 'USDL' },
      { kind: 'confirming' }, { kind: 'approving', assetSymbol: 'USDL' }, { kind: 'quote-refresh' }, { kind: 'deployment-unavailable' },
      { kind: 'ready', side: 'buy', tokenSymbol: 'EMBR' },
    ];
    for (const side of ['buy', 'sell'] as TradeSide[]) {
      for (const state of states) {
        const container = render(<TradeMainAction state={state} side={side} onClick={noop} />);
        const button = container.querySelector<HTMLButtonElement>('[data-trade-piece="action"]')!;
        const names = classes(button);
        expect(names).toEqual(expect.arrayContaining(side === 'buy' ? ['bg-accent', 'text-on-accent'] : ['bg-danger', 'text-on-danger']));
        expect(names.filter(name => /surface-inverse|text-canvas|bg-surface|soft/.test(name))).toEqual([]);
        expect(names).toEqual(expect.arrayContaining(['h-control-height-md', 'w-full', 'rounded-sm']));
        const waiting = ['enter-amount', 'insufficient', 'deployment-unavailable'].includes(state.kind);
        expect(names.includes('opacity-60')).toBe(waiting);
      }
    }
    const sheet = render(<TradeMainAction state={{ kind: 'enter-amount' }} side="buy" size="lg" onClick={noop} />);
    expect(classes(sheet.querySelector('[data-trade-piece="action"]'))).toContain('h-10');
  });

  test('quickAmountsDistinguishOnlyTheSelectedPreset', () => {
    const buy = render(<QuickAmounts amount="100" unit="USDL" onSelect={noop} />);
    const buyChips = Array.from(buy.querySelectorAll<HTMLButtonElement>('[data-trade-piece="quick"] button'));
    expect(buyChips.map(chip => chip.textContent)).toEqual(['25', '100', '250']);
    expect(buyChips.map(chip => chip.getAttribute('aria-label'))).toEqual(['25 USDL', '100 USDL', '250 USDL']);
    for (const chip of buyChips) {
      expect(chip.querySelector('svg')).not.toBeNull();
      const selected = chip.textContent === '100';
      expect(chip.getAttribute('aria-pressed')).toBe(String(selected));
      expect(classes(chip)).toEqual(expect.arrayContaining(['h-8', 'rounded-xs', ...(selected ? ['bg-surface-3', 'text-text'] : ['bg-surface-2', 'text-text-muted'])]));
    }
    // The sell side has no quick row: its percent chips are the shares row (sellShowsOneRowOfPercentChips).
    // No quick-amount setting exists yet, so no edit control is drawn.
    expect(buy.querySelector('[data-trade-piece="quick"] [aria-label*="Edit"]')).toBeNull();
  });

  test('quote and receipt values stay together even when the label needs its own line', () => {
    const container = render(
      <div dir="rtl">
        <TradePreview side="buy" tokenSymbol="EMBR" tokenDecimals={6} outputRaw={2498234567890n}
          minOutRaw={2473252222211n} impactBps={25} quoteAge={1} loading={false} />
        <OrderSummary symbol="EMBR" side="buy" loading={false} />
      </div>,
    );
    const values = container.querySelectorAll('dd');
    expect(values).toHaveLength(8);
    for (const value of values) {
      expect(classes(value.parentElement)).toContain('flex-wrap');
      expect(classes(value)).toEqual(expect.arrayContaining(['whitespace-nowrap', 'tabular-nums', 'font-semibold']));
      expect(classes(value)).not.toContain('truncate');
      expect(value.dir).toBe('ltr');
    }
  });

  test('feeLineIsOneMutedLine', () => {
    const container = render(<FeeLine feePercent={null} slippageBps={100} />);
    const line = container.querySelector('[data-trade-piece="fee"]')!;
    expect(classes(line)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(line.textContent).toBe('Slippage 1.0%Fee included in price');
  });

  test('tradePanelOrdersThePiecesSignedOut', () => {
    trade.current = fixture();
    const container = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(pieces(container)).toEqual(['pair', 'amount', 'shares', 'balance', 'action', 'fee', 'quick']);
    const action = container.querySelector<HTMLButtonElement>('[data-trade-piece="action"]')!;
    expect(action.textContent).toBe('Connect wallet to trade');
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent']));
    expect(classes(action)).not.toContain('opacity-60');
    // Shares are subdued without a balance, Max sits in the balance line, and the empty history strip is gone.
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>('[data-trade-piece="shares"] button')).every(chip => chip.disabled)).toBe(true);
    expect(container.querySelector('[data-trade-piece="quick"]')?.textContent).not.toContain('Max');
    expect(container.querySelector('[data-trade-piece="balance"]')?.lastElementChild?.textContent).toBe('Max');
    expect(container.querySelector('section[aria-label="Recent trades"]')).toBeNull();
    expect(container.querySelector('[data-amount-field] [data-currency-sign]')?.textContent).toBe('$');
  });

  test('tradePanelSellSideSignedIn', () => {
    trade.current = fixture({ ...SIGNED_IN, isBuy: false, inputDecimals: 18 });
    const container = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(pieces(container)).toEqual(['pair', 'amount', 'shares', 'balance', 'action', 'fee']);
    const action = container.querySelector<HTMLButtonElement>('[data-trade-piece="action"]')!;
    expect(action.textContent).toBe('Enter an amount');
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-danger', 'text-on-danger', 'opacity-60']));
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>('[data-trade-piece="shares"] button')).every(chip => !chip.disabled)).toBe(true);
    expect(container.querySelector('[data-amount-field] [data-currency-sign]')).toBeNull();
    expect(container.querySelector('[data-trade-piece="shares"]')?.textContent).toBe('25%50%75%100%');
    expect(container.querySelector('[data-trade-piece="quick"]')).toBeNull();
  });

  test('recentTradesShowOnlyWithRows', () => {
    const attempt = { attempt: { txHash: `0x${'ab'.repeat(32)}`, action: 'buy', submittedAt: 1 }, state: 'confirmed_success', receipt: { blockNumber: 1n } };
    trade.current = fixture({ ...SIGNED_IN, journeyState: { attempts: [attempt] } });
    const container = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(container.querySelector('section[aria-label="Recent trades"]')).not.toBeNull();
  });

  test('amountFieldUsesTheSharedFieldRing', () => {
    const { FormField } = primitives;
    // Any utility that draws, removes or offsets an outline, or colours the edge, would sit above the field rules.
    const ownRing = (names: string[]) => names.filter(name => /^(?:[\w-]+:)*!?(?:outline|ring)(?:-[\w[\]().%-]+)?!?$/.test(name) || name.startsWith('focus-within:'));
    const edgeColour = (names: string[]) => names.filter(name => /^(?:[\w-]+:)*!?border-(?!\d|x\b|y\b|[trbl]\b)[\w-]+!?$/.test(name));
    for (const errorCode of [undefined, 'invalid_decimal']) {
      const container = render(<AmountInput look="field" currencySign="$" amount="25" onChange={noop} inputDecimals={6} inputSymbol="USDL" onCycleUnit={noop} errorCode={errorCode} />);
      const field = container.querySelector<HTMLElement>('[data-amount-field]')!;
      const input = field.querySelector('input')!;
      expect(classes(field)).toContain('sl-field');
      expect(ownRing(classes(field))).toEqual([]);
      // Height, radius and surface stay; the sign, the value and the unit chip stay inside the shell.
      expect(classes(field)).toEqual(expect.arrayContaining(['min-h-control-height-md', 'rounded-sm', 'bg-surface-2']));
      expect(field.querySelector('[data-currency-sign]')).not.toBeNull();
      expect(field.querySelector('[data-unit-chip]')).not.toBeNull();
      expect(input.closest('.sl-field')).toBe(field);
      if (errorCode) {
        // As on the shared input: the input carries aria-invalid and the .sl-field rule draws the danger edge, so the
        // shell carries no edge colour of its own that would sit above that rule.
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(field.matches('.sl-field:has([aria-invalid="true"])')).toBe(true);
        expect(edgeColour(classes(field))).toEqual([]);
      } else {
        expect(input.hasAttribute('aria-invalid')).toBe(false);
        expect(field.matches('.sl-field:has([aria-invalid="true"])')).toBe(false);
      }
    }
    const shared = render(<FormField id="shared-amount" label="Amount" invalid inputProps={{ value: '', onChange: noop }} />);
    const shell = shared.querySelector<HTMLElement>('.sl-field')!;
    expect(shell.matches('.sl-field:has([aria-invalid="true"])')).toBe(true);
    expect(edgeColour(classes(shell))).toEqual([]);
    expect(ownRing(classes(shell))).toEqual([]);
  });

  test('tradeRecoveryReachableWithoutHistory', () => {
    const recoverHash = vi.fn(async () => {});
    const recoveryControls = (container: HTMLElement) => Array.from(container.querySelectorAll('summary')).filter(summary => summary.textContent === 'Find a trade by transaction ID');
    const strip = (container: HTMLElement) => container.querySelector('section[aria-label="Recent trades"]');

    // Signed in, nothing in this browser: one quiet control under the fee line opens the recovery form.
    trade.current = fixture({ ...SIGNED_IN, journey: { recoverHash }, journeyState: { attempts: [] } });
    const empty = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(strip(empty)).toBeNull();
    const [summary] = recoveryControls(empty);
    expect(recoveryControls(empty)).toHaveLength(1);
    const control = summary.closest('details')!;
    expect(empty.querySelector('[data-trade-piece="fee"]')?.nextElementSibling).toBe(control);
    expect(classes(summary)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect([...classes(control), ...classes(summary)].filter(name => /^(?:bg-|border|rounded|shadow|p[xy]?-)/.test(name))).toEqual([]);
    expect(control.open).toBe(false);
    act(() => { summary.click(); });
    expect(control.open).toBe(true);
    const hashInput = control.querySelector<HTMLInputElement>('input[aria-label="Transaction ID"]')!;
    expect(hashInput).not.toBeNull();
    expect(control.querySelector('select[aria-label="Trade type"]')).not.toBeNull();
    const hash = `0x${'cd'.repeat(32)}`;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(hashInput, hash);
      hashInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const find = Array.from(control.querySelectorAll('button')).find(button => button.textContent === 'Find trade')!;
    act(() => { find.click(); });
    expect(recoverHash).toHaveBeenCalledWith(hash, 'buy');

    // With history the strip shows as before, holding the form, and the extra control is not drawn.
    const attempt = { attempt: { txHash: `0x${'ab'.repeat(32)}`, action: 'buy', submittedAt: 1 }, state: 'confirmed_success', receipt: { blockNumber: 1n } };
    trade.current = fixture({ ...SIGNED_IN, journey: { recoverHash }, journeyState: { attempts: [attempt] } });
    const withHistory = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(strip(withHistory)).not.toBeNull();
    expect(recoveryControls(withHistory)).toHaveLength(1);
    expect(strip(withHistory)!.contains(recoveryControls(withHistory)[0])).toBe(true);

    // Signed out: neither.
    trade.current = fixture();
    const signedOut = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(strip(signedOut)).toBeNull();
    expect(recoveryControls(signedOut)).toEqual([]);
  });

  test('sheetPanelPutsCloseBesideSettingsAndTallerAction', () => {
    trade.current = fixture();
    const onClose = vi.fn();
    const container = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" presentation="sheet" onClose={onClose} />);
    const pair = container.querySelector('[data-trade-piece="pair"]')!;
    const close = pair.querySelector<HTMLButtonElement>('button[aria-label="Close trade drawer"]')!;
    expect(close).not.toBeNull();
    expect(pair.querySelector('[role="radiogroup"]')?.contains(close)).toBe(false);
    act(() => { close.click(); });
    expect(onClose).toHaveBeenCalledOnce();
    expect(classes(container.querySelector('[data-trade-piece="action"]'))).toContain('h-10');
    expect(classes(container.querySelector('form'))).not.toContain('bg-surface-1');
  });

  test('coinSideCardHoldsTheTradePanelWithoutACardOfItsOwn', () => {
    // The coin page's side column is one card of sections: the panel mounts there as a section of that card.
    const layout = readFileSync(`${__dirname}/token-market-layout.tsx`, 'utf8');
    const main = layout.slice(layout.indexOf('export default function TokenMarketLayout'));
    const sideTrade = main.slice(main.indexOf('const trading = ('), main.indexOf('const notice ='));
    expect(sideTrade).toContain('coin-side-trade');
    expect(sideTrade).toMatch(/<TradePanel poolAddress=\{marketPool\} presentation="section" \/>/);
    const frame = (names: string[]) => names.filter(name => /^(?:[\w-]+:)*(?:border(?:-|$)|rounded|bg-|shadow)/.test(name));
    trade.current = fixture();
    const section = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" presentation="section" />);
    const form = classes(section.querySelector('form'));
    // No edge, radius or surface of its own; the padding of the card's other sections.
    expect(frame(form)).toEqual([]);
    expect(form).toContain('p-4');
    // The rail keeps its card for every other place it stands alone.
    const rail = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(classes(rail.querySelector('form'))).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'bg-surface-1', 'p-3']));
  });

  test('sellShowsOneRowOfPercentChips', () => {
    const percentChips = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLButtonElement>('form button')).filter(button => /^\d+%$/.test(button.textContent ?? ''));
    trade.current = fixture({ ...SIGNED_IN, isBuy: false, inputDecimals: 18 });
    const sell = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    // One row of percent chips in the share chips' place, and no quick-amounts row.
    expect(pieces(sell)).toEqual(['pair', 'amount', 'shares', 'balance', 'action', 'fee']);
    const row = sell.querySelector<HTMLElement>('[data-trade-piece="shares"]')!;
    expect(Array.from(row.querySelectorAll('button'), chip => chip.textContent)).toEqual(['25%', '50%', '75%', '100%']);
    expect(classes(row)).toEqual(expect.arrayContaining(['grid', 'grid-cols-4']));
    expect(percentChips(sell).map(chip => chip.textContent)).toEqual(['25%', '50%', '75%', '100%']);
    // Buy keeps its share chips and its quick amounts.
    trade.current = fixture({ ...SIGNED_IN });
    const buy = render(<TradePanel poolAddress="0x00000000000000000000000000000000000000b0" />);
    expect(pieces(buy)).toEqual(['pair', 'amount', 'shares', 'balance', 'action', 'fee', 'quick']);
    expect(Array.from(buy.querySelectorAll('[data-trade-piece="shares"] button'), chip => chip.textContent)).toEqual(['25%', '50%', '100%']);
    expect(buy.querySelector('[data-trade-piece="quick"]')?.textContent).toBe('25100250');
  });
});

test('a verified fill arriving before the submitted amount clears stays visible until the next edit', () => {
  const poolAddress = '0x00000000000000000000000000000000000000c1';
  const completion = {
    attempt: { txHash: '0x' + '1'.repeat(64) },
    fill: { pool: poolAddress, isBuy: true, inputRaw: 1000000n, outputRaw: 1000000000000000000n, tokenDecimals: 18, blockHeight: 123n, feeRaw: 30000n, feeAsset: { decimals: 6, symbol: 'USDL' } },
  };
  trade.current = fixture({ ...SIGNED_IN, amount: '1' });
  const container = render(<TradePanel poolAddress={poolAddress} />);
  const update = (amount: string) => {
    trade.current = fixture({ ...SIGNED_IN, amount, journeyState: { attempts: [], completion } });
    act(() => { mounted[0].root.render(<TradePanel poolAddress={poolAddress} />); });
  };
  update('1');
  update('');
  expect(container.textContent).toContain('Trade confirmed');
  update('2');
  update('');
  expect(container.textContent).not.toContain('Trade confirmed');
});
