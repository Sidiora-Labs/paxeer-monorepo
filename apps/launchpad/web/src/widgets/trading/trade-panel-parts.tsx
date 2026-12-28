'use client';
import { GetUsdl } from '@/widgets/funding/get-usdl';
import { priceUnavailable } from '@/widgets/trading/transaction-controls/quote-refresh';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { formatUnits } from 'viem';
import { ArrowDownUp, Check, LoaderCircle, Share2, Zap } from 'lucide-react';
import { Avatar, Button, NoticeBar, SegmentedControl, Toggle } from '@/ui/primitives';
import { formatTokenAmount, formatUsdl, safeFixed } from '@/utils/format';
import { cn } from '@/lib/utils';
import type { JourneyState } from './transaction-controls/runtime';
import { plainTradeError, type TradeError } from './trade-copy';
import { actionFailed, grantFailed } from './transaction-controls/order-wallet';

export const BUY_PRESETS = ['25', '100', '250'] as const;

export type TradeSide = 'buy' | 'sell';

const AMOUNT_ERRORS: Record<string, string> = {
  coin_not_chosen: 'Choose a coin first',
  awaiting_asset_metadata: 'Loading...',
  invalid_decimals: "This coin can't be traded right now",
  too_long: 'Amount is too long',
  invalid_decimal: 'Enter a number, like 10 or 2.5',
  excess_precision: 'Too many decimal places',
  uint256_overflow: 'That amount is too big',
  insufficient_balance: 'Not enough balance',
};

export function amountErrorText(code: string, decimals: number): string {
  const base = AMOUNT_ERRORS[code] ?? 'Enter a valid amount';
  return code === 'excess_precision' ? `${base}, use up to ${decimals}` : base;
}

/** Codes that mean the amount cannot be checked yet, not that it is wrong: a note, never an invalid field. */
export const PENDING_AMOUNT_CODES: ReadonlySet<string> = new Set(['coin_not_chosen', 'awaiting_asset_metadata']);

function pow10(n: number): bigint { return 10n ** BigInt(n); }

function decimalRatio(text: string): { raw: bigint; scale: number } | null {
  if (text.length > 80 || !/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return { raw: BigInt(whole + fraction), scale: fraction.length };
}

function scaledToDecimal(value: bigint, scale: number): string {
  if (scale === 0) return value.toString();
  const text = value.toString().padStart(scale + 1, '0');
  const whole = text.slice(0, text.length - scale);
  const fraction = text.slice(text.length - scale).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Exact rational conversion, rounded down only once at the asset's declared scale. */
export function convertByPrice(value: string, price: string, from: 'usdl' | 'token', outDecimals: number): string | null {
  if (!Number.isInteger(outDecimals) || outDecimals < 0 || outDecimals > 77) return null;
  const input = decimalRatio(value), rate = decimalRatio(price);
  if (!input || !rate || rate.raw === 0n) return null;
  const numerator = from === 'token' ? input.raw * rate.raw * pow10(outDecimals) : input.raw * pow10(rate.scale + outDecimals);
  const denominator = from === 'token' ? pow10(input.scale + rate.scale) : pow10(input.scale) * rate.raw;
  return scaledToDecimal(numerator / denominator, outDecimals);
}

// Buy / Sell header

interface TradeTabsProps {
  side: TradeSide;
  onSwitch: (side: TradeSide) => void;
  trailing?: ReactNode;
}

export function TradeTabs({ side, onSwitch, trailing }: TradeTabsProps) {
  return (
    <div className="flex items-center gap-2">
      <SegmentedControl<TradeSide>
        label="Trade side"
        size="md"
        tone="trade"
        fullWidth
        value={side}
        onChange={onSwitch}
        options={[{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }]}
        className="flex-1"
      />
      {trailing}
    </div>
  );
}

// Amount input

interface AmountInputProps {
  onBlur?: () => void;
  amount: string;
  onChange: (v: string) => void;
  inputDecimals: number;
  inputSymbol?: string;
  errorCode?: string;
  /** Unit shown to the right of the value; defaults to inputSymbol. */
  unitLabel?: string;
  /** When set, renders the unit as a toggle that cycles the entry unit. */
  onCycleUnit?: () => void;
  unitToggleDisabledReason?: string | null;
  /** Secondary line under the value (e.g. the converted estimate). */
  hint?: ReactNode;
  disabled?: boolean;
  /**
   * 'field' draws the coin page look: one bordered field holding a muted currency sign, the amount and a small unit
   * chip that flips the unit. The default keeps the bare input the terminal card uses.
   */
  look?: 'input' | 'field';
  /** Muted sign before the amount in the 'field' look (for an amount in USDL). */
  currencySign?: string | null;
}

export function AmountInput({ onBlur, amount, onChange, inputDecimals, inputSymbol = 'USDL', errorCode, unitLabel, onCycleUnit, unitToggleDisabledReason, hint, disabled = false, look = 'input', currencySign = null }: AmountInputProps) {
  const inputId = useId();
  const errorId = useId();
  const hintId = useId();
  const invalid = !!errorCode;
  const unit = unitLabel ?? inputSymbol;
  const describedBy = [invalid ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  const notes = (
    <>
      {hint ? <p dir="ltr" id={hintId} className="px-1 text-sm text-text-muted tabular-nums">{hint}</p> : null}
      {invalid ? <p id={errorId} role="alert" className="px-1 text-sm text-danger">{amountErrorText(errorCode, inputDecimals)}</p> : null}
    </>
  );
  if (look === 'field') {
    return (
      <div data-trade-piece="amount" className="space-y-1.5">
        {/* A .sl-field shell like the shared text input: keyboard focus draws the one ring on the shell, a click draws
            none, and the input's aria-invalid gives the shell its danger edge, so no edge colour is set here when invalid. */}
        <div
          data-amount-field=""
          className={cn('sl-field flex min-h-control-height-md min-w-0 items-center gap-1.5 rounded-sm border bg-surface-2 ps-3 pe-1.5 transition-colors duration-fast', !invalid && 'border-surface-3')}
        >
          <label htmlFor={inputId} className="sr-only">Trade amount in {unit}</label>
          {currencySign ? <span data-currency-sign="" aria-hidden="true" className="shrink-0 text-md font-semibold text-text-muted">{currencySign}</span> : null}
          <input
            id={inputId} onBlur={onBlur}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            maxLength={80}
            value={amount}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            placeholder="0"
            className="-my-px h-full min-w-0 flex-1 bg-transparent text-md font-semibold text-text tabular-nums placeholder:text-text-faint outline-none disabled:text-text-disabled"
          />
          {onCycleUnit ? (
            <button
              type="button"
              onClick={onCycleUnit}
              disabled={!!unitToggleDisabledReason}
              aria-label={`Switch unit, currently ${unit}`}
              title={unitToggleDisabledReason ?? `Switch unit, currently ${unit}`}
              className="group -my-px inline-flex max-w-1/2 items-center justify-center rounded-xs text-sm font-semibold text-text-muted disabled:cursor-not-allowed disabled:text-text-disabled"
            >
              {/* The chip draws 32 px; the button around it keeps the phone touch target. */}
              <span data-unit-chip="" className="inline-flex min-h-8 min-w-0 items-center gap-1 rounded-xs bg-surface-3 px-2 transition-colors duration-fast group-enabled:group-hover:bg-surface-hover group-enabled:group-hover:text-text">
                <span className="min-w-0 break-all" title={unit}>{unit}</span>
                <ArrowDownUp aria-hidden="true" className="size-icon-md shrink-0" />
              </span>
            </button>
          ) : (
            <span data-unit-chip="" className="inline-flex min-h-8 max-w-1/2 items-center rounded-xs bg-surface-3 px-2 text-sm font-semibold text-text-muted"><span className="min-w-0 break-all" title={unit}>{unit}</span></span>
          )}
        </div>
        {notes}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="relative flex items-center">
        <label htmlFor={inputId} className="sr-only">Trade amount in {unit}</label>
        <input
          id={inputId} onBlur={onBlur}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          maxLength={80}
          value={amount}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0"
          className={cn('min-h-control-height-md min-w-0 flex-1 rounded-sm border bg-surface-2 pl-3 pr-28 text-md font-bold text-text tabular-nums placeholder:text-text-faint transition-colors duration-fast disabled:text-text-disabled', invalid ? 'border-danger' : 'border-surface-3')}
        />
        {onCycleUnit ? (
          <button
            type="button"
            onClick={onCycleUnit}
            disabled={!!unitToggleDisabledReason}
            aria-label={`Switch unit, currently ${unit}`}
            title={unitToggleDisabledReason ?? `Switch unit, currently ${unit}`}
            className="absolute right-3 inline-flex h-7 shrink-0 items-center gap-1 rounded-pill bg-surface-3 px-2 text-xs font-medium text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text disabled:cursor-not-allowed disabled:text-text-disabled disabled:hover:bg-surface-3"
          >
            <span className="min-w-0 max-w-24 truncate" title={unit}>{unit}</span>
            <ArrowDownUp aria-hidden="true" className="size-icon-sm" />
          </button>
        ) : (
          <span className="absolute right-3 min-w-0 max-w-24 truncate text-xs font-medium text-text-muted" title={unit}>{unit}</span>
        )}
      </div>
      {notes}
    </div>
  );
}

// Presets

/** Longest chip text that fits a quarter of the 1440 right rail at text-sm bold without wrapping. */
const PRESET_TEXT_MAX = 6;
const compactAmount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

/**
 * Chip text for a USDL preset amount: the plain amount when short, otherwise a compact form
 * ("1.5K", "2.25M"), so a user preset of up to 12 integer and 6 fraction digits stays on one line.
 * The chip's accessible name and title carry the exact amount.
 */
export function presetAmountText(amount: string): string {
  if (amount.length <= PRESET_TEXT_MAX) return amount;
  const value = Number(amount);
  if (!Number.isFinite(value)) return amount;
  if (value < 0.01) return '<0.01';
  if (value >= 1000) return compactAmount.format(value);
  const fixed = safeFixed(value, Math.max(0, PRESET_TEXT_MAX - 1 - String(Math.trunc(value)).length));
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

interface PresetChipProps {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  label?: string;
  /** Tighter type for the terminal quick-trade card's narrower grid. */
  size?: 'sm' | 'xs';
}

/**
 * Quick-amount chip shared by the coin page Buy panel and the terminal quick-trade card.
 * Single line by construction: no wrapping, no clipping; callers keep the text short (amount only,
 * the unit is shown once by the row or the input adornment).
 */
export function PresetChip({ active = false, disabled = false, onClick, children, label, size = 'sm' }: PresetChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex border border-transparent h-8 min-w-0 items-center justify-center whitespace-nowrap rounded-xs font-semibold tabular-nums transition-colors duration-fast',
        size === 'sm' ? 'px-2 text-sm' : 'px-1 text-xs',
        active ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text',
        disabled && 'cursor-not-allowed text-text-disabled hover:bg-surface-2 hover:text-text-disabled',
      )}
    >
      {children}
    </button>
  );
}

// Balance row

interface BalanceRowProps {
  side: TradeSide;
  usdlBalance: bigint | null;
  tokenBalance: bigint | null;
  tokenDecimals: number;
  tokenSymbol: string;
  /** Reason the latest live chain read failed; the only case the row is marked stale. */
  error?: string;
  onMax: () => void;
}

/** Public token balance of the connected wallet. */
export function BalanceRow({ side, usdlBalance, tokenBalance, tokenDecimals, tokenSymbol, error, onMax }: BalanceRowProps) {
  const held = side === 'buy' ? usdlBalance : tokenBalance;
  const value = held === null
    ? (error ? '—' : 'Loading...')
    : side === 'buy'
      ? formatUsdl(held, { fractionDigits: 2 })
      : formatTokenAmount(held, tokenDecimals, { compact: false, maxFraction: 6 });
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        <span className="text-text-muted">Balance</span>
        <span data-balance-value="" dir="ltr" className="whitespace-nowrap font-semibold text-text tabular-nums">
          {value}
          {side === 'sell' && held !== null ? <>{' '}<span className="inline-block align-bottom" title={tokenSymbol}>{tokenSymbol}</span></> : null}
        </span>
        {error && held !== null ? <span data-balance-stale="" className="text-warning">may be out of date</span> : null}
      </div>
      <Button variant="link" size="sm" data-keeps-size className="sl-hit-area shrink-0 whitespace-nowrap" onClick={onMax} disabled={held === null}>Max</Button>
    </div>
  );
}

// Two-step indicator

interface TradeStepsProps {
  side: TradeSide;
  assetSymbol: string;
  needsApproval: boolean;
}

export function TradeSteps({ side, assetSymbol, needsApproval }: TradeStepsProps) {
  const steps = [`Approve ${assetSymbol}`, side === 'buy' ? 'Buy' : 'Sell'];
  const activeIndex = needsApproval ? 0 : 1;
  return (
    <ol aria-label="Trade steps" className="grid grid-cols-2 gap-2 text-xs">
      {steps.map((step, index) => {
        const done = index < activeIndex;
        const active = index === activeIndex;
        return (
          <li
            key={step}
            aria-current={active ? 'step' : undefined}
            className={cn('flex items-center gap-1.5 rounded-sm px-2 py-1.5', active ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-text-muted')}
          >
            <span className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded-pill text-2xs font-bold', active ? 'bg-accent text-on-accent' : done ? 'bg-success-soft text-success' : 'bg-surface-3 text-text-muted')}>
              {done ? <Check aria-hidden="true" className="size-3" /> : index + 1}
            </span>
            <span className="min-w-0 truncate font-bold" title={step}>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}

// Quote summary

// Move a long value below its label as a unit, keeping it against the inline end.
const orderRowClass = 'flex flex-wrap items-baseline justify-end gap-x-2 [&>dt]:grow';

export function OrderSummary({ fill, symbol, loading, side }: {
  fill?: NonNullable<JourneyState['completion']>['fill'];
  symbol: string;
  loading: boolean;
  side: TradeSide;
}) {
  const buy = side === 'buy';
  const input = buy ? 'USDL' : symbol;
  const output = buy ? symbol : 'USDL';
  const amount = (raw: bigint, decimals: number) =>
    formatTokenAmount(raw, decimals, { compact: false, maxFraction: 6 });
  const price = fill ? Number(formatUnits(buy ? fill.inputRaw : fill.outputRaw, 6)) /
    Number(formatUnits(buy ? fill.outputRaw : fill.inputRaw, fill.tokenDecimals)) : 0;
  const rows = fill ? [
    ['You received', amount(fill.outputRaw, buy ? fill.tokenDecimals : 6) + ' ' + output],
    ['You paid', amount(fill.inputRaw, buy ? 6 : fill.tokenDecimals) + ' ' + input],
    ['Average price', Number(price.toPrecision(6)) + ' USDL'],
    ['Block', fill.blockHeight.toString()],
  ] : [
    ['You receive', '— ' + output],
    ['Minimum received', '— ' + output],
    ['Price impact', '—'],
    ['Price updated', loading ? 'Checking price...' : 'Awaiting amount'],
  ];
  return (
    <>
      <dl aria-live="polite" className="space-y-1 rounded-sm bg-surface-2 p-2.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className={orderRowClass}>
            <dt className="text-text-muted">{label}</dt>
            <dd dir="ltr" className="whitespace-nowrap font-semibold text-text tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-text-muted">
        <span dir="ltr" className={fill ? 'font-semibold text-success' : undefined}>{fill ? 'Trade confirmed' : 'Price per ' + symbol}</span>
        <span dir="ltr" className="whitespace-nowrap font-semibold tabular-nums">Fee {fill ? amount(fill.feeRaw, fill.feeAsset.decimals) + ' ' + input : '—'}</span>
      </div>
    </>
  );
}

interface TradePreviewProps {
  side: TradeSide;
  tokenSymbol: string;
  tokenDecimals: number;
  outputRaw: bigint | null;
  minOutRaw: bigint | null;
  impactBps: number | null;
  quoteAge: number | null;
  loading: boolean;
}

function impactTone(bps: number): string {
  if (bps > 1000) return 'text-danger';
  if (bps > 300) return 'text-warning';
  return 'text-success';
}

export function TradePreview({ side, tokenSymbol, tokenDecimals, outputRaw, minOutRaw, impactBps, quoteAge, loading }: TradePreviewProps) {
  const fmt = (raw: bigint | null) => raw === null ? null : side === 'buy' ? `${formatTokenAmount(raw, tokenDecimals, { compact: false, maxFraction: 6 })} ${tokenSymbol}` : formatUsdl(raw, { fractionDigits: 4 });
  const pending = <span className="inline-block h-3 w-16 rounded-xs bg-skeleton" aria-hidden="true" />;
  const rows: Array<{ label: string; value: ReactNode; className?: string }> = [
    { label: 'You receive', value: fmt(outputRaw) ?? (loading ? pending : '—') },
    { label: 'Minimum received', value: fmt(minOutRaw) ?? (loading ? pending : '—') },
    { label: 'Price impact', value: impactBps === null ? (loading ? pending : '—') : `${safeFixed(impactBps / 100, 2)}%`, className: impactBps === null ? undefined : impactTone(impactBps) },
  ];
  return (
    <dl aria-live="polite" aria-busy={loading || undefined} className="space-y-1 rounded-sm bg-surface-2 p-2.5 text-sm">
      {rows.map(row => (
        <div key={row.label} className={orderRowClass}>
          <dt className="text-text-muted">{row.label}</dt>
          <dd dir="ltr" className={cn('whitespace-nowrap font-semibold text-text tabular-nums', row.className)} title={typeof row.value === 'string' ? row.value : undefined}>{row.value}</dd>
        </div>
      ))}
      {quoteAge !== null ? (
        <div className={orderRowClass}>
          <dt className="text-text-faint">Price updated</dt>
          <dd dir="ltr" className="whitespace-nowrap font-semibold text-text-faint tabular-nums">{quoteAge}s ago</dd>
        </div>
      ) : null}
    </dl>
  );
}

// Approval amount choice

interface ApprovalCheckboxProps {
  unlimited: boolean;
  onChange: (v: boolean) => void;
  assetSymbol: string;
}

export function ApprovalCheckbox({ unlimited, onChange, assetSymbol }: ApprovalCheckboxProps) {
  const labelId = useId();
  const helpId = useId();
  return (
    <div className="flex items-start justify-between gap-3 rounded-sm bg-surface-2 p-2.5">
      <div className="min-w-0 space-y-0.5">
        <p id={labelId} className="text-xs font-semibold text-text">Approve unlimited {assetSymbol}</p>
        <p id={helpId} className="text-2xs text-text-faint">Skip the approval step on future trades. Approving only this amount is safer.</p>
      </div>
      <Toggle size="sm" checked={unlimited} onChange={onChange} labelledBy={labelId} describedBy={helpId} />
    </div>
  );
}

// Primary action

export type TradeActionState =
  | { kind: 'connect' }
  | { kind: 'sign-in' }
  | { kind: 'switch-network'; busy: boolean }
  | { kind: 'deployment-unavailable' }
  | { kind: 'enter-amount' }
  | { kind: 'insufficient'; assetSymbol: string }
  | { kind: 'approving'; assetSymbol: string }
  | { kind: 'confirming' }
  | { kind: 'permit' }
  | { kind: 'approve'; assetSymbol: string }
  | { kind: 'quote-pending' }
  | { kind: 'quote-refresh' }
  | { kind: 'ready'; side: TradeSide; tokenSymbol: string };

interface ActionButtonProps {
  onIntent?: () => void;
  state: TradeActionState;
  side: TradeSide;
  onClick: () => void;
}

export function quoteActionState({ quoteUnavailable, quoteRequesting, balancesFresh, side, tokenSymbol }: {
  quoteUnavailable: boolean; quoteRequesting: boolean; balancesFresh: boolean; side: TradeSide; tokenSymbol: string;
}): TradeActionState {
  if (quoteRequesting) return { kind: 'quote-pending' };
  if (!balancesFresh) return { kind: 'quote-refresh' };
  if (quoteUnavailable) return { kind: 'quote-refresh' };
  return { kind: 'ready', side, tokenSymbol };
}

export function TradeQuoteNotices({ priceMoved, staleQuoteCause, error, onRefresh }: {
  priceMoved: boolean; staleQuoteCause?: 'aged' | 'moved'; error: TradeError | null | undefined; onRefresh: () => void;
}) {
  return (
    <>
      {priceMoved || staleQuoteCause === 'aged' ? (
        <NoticeBar tone="warning" surface={1} wrap action={<Button size="sm" variant="secondary" onClick={onRefresh}>Refresh</Button>}>
          {staleQuoteCause === 'aged' ? 'The price is out of date. Refresh to see the current price.' : 'The price moved. Refresh to see the new price.'}
        </NoticeBar>
      ) : null}
      {error ? (
        <NoticeBar tone="danger" surface={1} wrap action={<Button size="sm" variant="secondary" onClick={onRefresh}>{error === priceUnavailable ? 'Try again' : 'Refresh'}</Button>}>
          {plainTradeError(error).startsWith('Not enough') ? <GetUsdl /> : null}
          {error === priceUnavailable || error === actionFailed || error === grantFailed ? error : plainTradeError(error)}
        </NoticeBar>
      ) : null}
    </>
  );
}

export function actionLabel(state: TradeActionState): string {
  switch (state.kind) {
    case 'connect': return 'Connect wallet to trade';
    case 'sign-in': return 'Connect wallet to trade';
    case 'switch-network': return state.busy ? 'Switching...' : 'Switch to Paxeer';
    case 'deployment-unavailable': return "Trading isn't available yet";
    case 'enter-amount': return 'Enter an amount';
    case 'insufficient': return `Not enough ${state.assetSymbol}`;
    case 'approving': return 'Approving...';
    case 'permit': return 'Sign permit in wallet';
    case 'confirming': return 'Confirming...';
    case 'approve': return `Approve ${state.assetSymbol}`;
    case 'quote-pending': return 'Getting price...';
    case 'quote-refresh': return 'Refresh price';
    case 'ready': return 'Place trade';
  }
}

export function ActionButton({ onIntent, state, side, onClick }: ActionButtonProps) {
  const label = actionLabel(state);
  const loading = state.kind === 'permit' || state.kind === 'approving' || state.kind === 'confirming' || (state.kind === 'switch-network' && state.busy);
  const disabled = state.kind === 'deployment-unavailable' || state.kind === 'enter-amount' || state.kind === 'insufficient' || state.kind === 'quote-pending' || loading;
  if (state.kind === 'insufficient') {
    return (
      <>
      <button type="button" disabled aria-disabled="true" className="min-h-control-height-md w-full cursor-not-allowed rounded-sm bg-danger-soft px-5 text-base font-bold text-danger">
        {label}
      </button>
      {state.kind === 'insufficient' && side === 'buy' ? <GetUsdl /> : null}
    </>
    );
  }
  const variant = state.kind === 'connect' || state.kind === 'sign-in' ? 'inverse' : side === 'sell' ? 'danger' : 'primary';
  return (
    <Button onPointerDown={onIntent} onTouchStart={onIntent} variant={variant} size="md" fullWidth loading={loading} disabled={disabled} onClick={onClick}>
      {label}
    </Button>
  );
}

// Footer

interface FeeFooterProps {
  feePercent: number | null;
  slippageBps: number;
  feeComponentsRaw: string | null;
}

export function FeeFooter({ feePercent, slippageBps, feeComponentsRaw }: FeeFooterProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-text-muted">
      <span dir="ltr" className="whitespace-nowrap tabular-nums">Slippage {safeFixed(slippageBps / 100, slippageBps % 100 === 0 ? 1 : 2)}%</span>
      <span dir="ltr" className="whitespace-nowrap tabular-nums">{feePercent !== null ? `Fee ${feePercent}%` : feeComponentsRaw ? 'Fee included in price' : 'Fee included in price'}</span>
    </div>
  );
}

// Share PnL

interface SharePnlButtonProps {
  tokenName: string;
  state: 'idle' | 'minting' | 'ready' | 'error';
  errorMessage?: string;
  onClick: () => void;
}

export function SharePnlButton({ tokenName, state, errorMessage, onClick }: SharePnlButtonProps) {
  return (
    <div className="space-y-1">
      <Button
        variant="secondary"
        size="sm"
        fullWidth
        loading={state === 'minting'}
        disabled={state === 'minting'}
        icon={<Share2 />}
        onClick={onClick}
        title="Make a card to share your profit or loss"
      >
        {state === 'minting' ? 'Creating card...' : `Share my ${tokenName} PnL`}
      </Button>
      {state === 'error' && errorMessage ? <p role="alert" className="text-xs text-danger">{plainTradeError(errorMessage, "Couldn't create your card, try again")}</p> : null}
    </div>
  );
}

// Coin page panel: side pair, shares, balance line, main action, quick amounts and fee line

/** Tint of the chosen side and fill of its main action: accent for Buy, danger for Sell. */
const SIDE_TINT: Record<TradeSide, string> = { buy: 'bg-accent-soft text-accent', sell: 'bg-danger-soft text-danger' };
const SIDE_FILL: Record<TradeSide, string> = { buy: 'bg-accent text-on-accent', sell: 'bg-danger text-on-danger' };
const SIDE_FILL_HOVER: Record<TradeSide, string> = { buy: 'hover:bg-accent-hover active:bg-accent-active', sell: 'hover:bg-danger-strong active:bg-danger' };

/** Classes of a main trade action filled with the side's colour; 'lg' is the phone sheet and fixed action height. */
export function tradeActionClass(side: TradeSide, size: 'md' | 'lg' = 'md'): string {
  return cn(
    'relative inline-flex w-full min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-sm border border-transparent px-4 text-base font-semibold transition-colors duration-fast',
    size === 'lg' ? 'h-10' : 'h-control-height-md',
    SIDE_FILL[side],
  );
}

const SIDES: ReadonlyArray<{ value: TradeSide; label: string }> = [{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }];

/** Buy and Sell as two equal buttons: the chosen side carries a tint of its colour, the other is a plain surface. */
export function TradeSidePair({ side, onSwitch, trailing }: TradeTabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? SIDES.length - 1 : delta ? (index + delta + SIDES.length) % SIDES.length : null;
    if (target === null) return;
    event.preventDefault();
    onSwitch(SIDES[target].value);
    refs.current[target]?.focus();
  };
  return (
    <div data-trade-piece="pair" className="flex items-center gap-2">
      <div role="radiogroup" aria-label="Trade side" className="grid min-w-0 flex-1 grid-cols-2 gap-2">
        {SIDES.map((option, index) => {
          const chosen = option.value === side;
          return (
            <button
              key={option.value}
              ref={element => { refs.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={chosen ? 0 : -1}
              onClick={() => onSwitch(option.value)}
              onKeyDown={event => onKeyDown(event, index)}
              className={cn(
                'inline-flex h-control-height-md min-w-0 items-center justify-center whitespace-nowrap rounded-sm border border-transparent px-3 text-base font-semibold transition-colors duration-fast',
                chosen ? SIDE_TINT[option.value] : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {trailing ? <div className="flex shrink-0 items-center gap-1">{trailing}</div> : null}
    </div>
  );
}

export const SHARE_PCTS = [25, 50, 100] as const;
/** The sell side's one row of percent chips: shares of the holding. */
export const SELL_SHARE_PCTS = [25, 50, 75, 100] as const;

const shareChipClass = 'inline-flex h-8 min-w-0 items-center justify-center whitespace-nowrap rounded-xs border border-transparent px-2 text-sm font-semibold tabular-nums transition-colors duration-fast';

interface ShareChipsProps {
  /** Buy takes shares of the USDL balance; sell takes shares of the holding, its one row of percent chips. */
  side?: TradeSide;
  /** Balance a share is taken of; the chips are subdued while it is unknown or empty. */
  balance: bigint | null;
  decimals: number;
  amount: string;
  /** Unit of the balance, for the chips' accessible names. */
  unit: string;
  onSelect: (pct: number) => void;
}

/** 25%, 50% and 100% of the balance being spent on the buy side; 25%, 50%, 75% and 100% of the holding on the sell side. */
export function ShareChips({ side = 'buy', balance, decimals, amount, unit, onSelect }: ShareChipsProps) {
  const disabled = balance === null || balance === 0n;
  const sell = side === 'sell';
  const pcts: readonly number[] = sell ? SELL_SHARE_PCTS : SHARE_PCTS;
  return (
    <div
      data-trade-piece="shares"
      role="group"
      aria-label={sell ? 'Portion of holdings to sell' : `Share of your ${unit}`}
      className={cn('grid gap-2', sell ? 'grid-cols-4' : 'grid-cols-3')}
    >
      {pcts.map(pct => {
        const portion = balance !== null ? (balance * BigInt(pct)) / 100n : 0n;
        const active = !disabled && amount !== '' && amount === formatUnits(portion, decimals);
        return (
          <button
            key={pct}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            aria-label={sell ? `Sell ${pct} percent of holdings` : `${pct} percent of your ${unit}`}
            onClick={() => onSelect(pct)}
            className={cn(
              shareChipClass,
              active ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text',
              disabled && 'cursor-not-allowed text-text-disabled hover:bg-surface-2 hover:text-text-disabled',
            )}
          >
            {pct}%
          </button>
        );
      })}
    </div>
  );
}

interface BalanceLineProps {
  side: TradeSide;
  /** False before the viewer can trade: the line shows a dash and Max is off. */
  available: boolean;
  usdlBalance: bigint | null;
  tokenBalance: bigint | null;
  tokenDecimals: number;
  tokenSymbol: string;
  tokenLogo: string | null;
  /** Reason the latest live chain read failed; the only case the line is marked stale. */
  error?: string;
  onMax: () => void;
}

/** The balance being spent with its token icon, and Max at the right. */
export function BalanceLine({ side, available, usdlBalance, tokenBalance, tokenDecimals, tokenSymbol, tokenLogo, error, onMax }: BalanceLineProps) {
  const held = available ? (side === 'buy' ? usdlBalance : tokenBalance) : null;
  const unit = side === 'buy' ? 'USDL' : tokenSymbol;
  const other = side === 'buy'
    ? tokenBalance !== null && formatTokenAmount(tokenBalance, tokenDecimals, { compact: false, maxFraction: 6 }) + ' ' + tokenSymbol
    : usdlBalance !== null && formatUsdl(usdlBalance, { fractionDigits: 2, unit: false }) + ' USDL';
  const value = !available
    ? '—'
    : held === null
      ? (error ? '—' : 'Loading...')
      : side === 'buy'
        ? formatUsdl(held, { fractionDigits: 2, unit: false })
        : formatTokenAmount(held, tokenDecimals, { compact: false, maxFraction: 6 });
  return (
    <div data-trade-piece="balance" className="flex min-h-6 items-center justify-between gap-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Avatar src={side === 'buy' ? null : tokenLogo} name={unit} size="xs" shape={side === 'buy' ? 'round' : 'square'} decorative />
        <span className="sr-only">Balance</span>
        <span data-balance-value="" dir="ltr" className="whitespace-nowrap font-semibold text-text tabular-nums" title={`${value} ${unit}`}>
          {value} <span className="font-normal text-text-muted">{unit}</span>
        </span>
        {available && other && (
          <span data-other-balance="" dir="ltr" className="break-all text-text-muted tabular-nums">
            <span aria-hidden="true">· </span>{other}
          </span>
        )}
        {error && held !== null ? <span data-balance-stale="" className="shrink-0 text-xs text-warning">may be out of date</span> : null}
      </div>
      <button
        type="button"
        onClick={onMax}
        disabled={held === null}
        aria-label={`Use full ${unit} balance`}
        className="shrink-0 rounded-xs bg-surface-2 px-2 py-1 text-sm font-semibold text-accent transition-colors duration-fast hover:underline disabled:cursor-not-allowed disabled:text-text-disabled disabled:no-underline"
      >
        Max
      </button>
    </div>
  );
}

interface TradeMainActionProps {
  onIntent?: () => void;
  state: TradeActionState;
  side: TradeSide;
  onClick: () => void;
  size?: 'md' | 'lg';
}

/**
 * The panel's one main action, filled with the side's colour in every state with dark text. While it waits for
 * input it keeps that colour at reduced strength; it is never the white or grey variant.
 */
export function TradeMainAction({ onIntent, state, side, onClick, size = 'md' }: TradeMainActionProps) {
  const label = actionLabel(state);
  const loading = state.kind === 'permit' || state.kind === 'approving' || state.kind === 'confirming' || (state.kind === 'switch-network' && state.busy);
  const waiting = state.kind === 'deployment-unavailable' || state.kind === 'enter-amount' || state.kind === 'insufficient';
  const disabled = waiting || state.kind === 'quote-pending' || loading;
  return (
    <>
      <button
      type="button"
      data-trade-piece="action"
      onPointerDown={onIntent}
      onTouchStart={onIntent}
      data-action-kind={state.kind}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={onClick}
      className={cn(tradeActionClass(side, size), (waiting || state.kind === 'quote-pending') && 'opacity-60', disabled ? 'cursor-not-allowed' : SIDE_FILL_HOVER[side])}
    >
      {loading ? <LoaderCircle aria-hidden="true" className="size-icon-md shrink-0 animate-spin" /> : null}
      <span dir="auto" className="min-w-0 whitespace-normal break-words">{label}</span>
    </button>
      {state.kind === 'insufficient' && side === 'buy' ? <GetUsdl /> : null}
    </>
  );
}

interface QuickAmountsProps {
  amount: string;
  /** Spending unit of the amounts. */
  unit: string;
  onSelect: (preset: string) => void;
}

/** The buy side's quick spending amounts; the sell side has its percent chips in the shares row instead. */
export function QuickAmounts({ amount, unit, onSelect }: QuickAmountsProps) {
  const bolt = <Zap aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />;
  return (
    <div data-trade-piece="quick" role="group" aria-label={`Quick ${unit} amounts`} className="grid grid-cols-3 gap-2">
      {BUY_PRESETS.map(preset => (
        <button key={preset} type="button" aria-pressed={amount === preset} aria-label={`${preset} ${unit}`} title={`${preset} ${unit}`} onClick={() => onSelect(preset)} className={cn(shareChipClass, 'gap-1', amount === preset ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text')}>
          {bolt}{presetAmountText(preset)}
        </button>
      ))}
    </div>
  );
}

/** Slippage and the fee note as one muted line under the main action. */
export function FeeLine({ feePercent, slippageBps }: { feePercent: number | null; slippageBps: number }) {
  return (
    <p data-trade-piece="fee" className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-text-muted tabular-nums">
      <span dir="ltr" className="whitespace-nowrap">Slippage {safeFixed(slippageBps / 100, slippageBps % 100 === 0 ? 1 : 2)}%</span>
      <span dir="ltr" className="whitespace-nowrap">{feePercent !== null ? `Fee ${feePercent}%` : 'Fee included in price'}</span>
    </p>
  );
}

export function OrderTerms({quote, decimals, symbol, slippage, needsApproval, atomic, sequential, permit}: {
  quote: import('./transaction-controls/domain').QuoteEnvelope;
  decimals: number; symbol: string; slippage: number; needsApproval: boolean; atomic?: boolean; sequential?: boolean; permit?: boolean;
}) {
  const {isBuy, inputRaw} = quote.context;
  const input = isBuy ? 'USDL' : symbol;
  const price = Number(formatUnits(isBuy ? inputRaw : quote.outputRaw, 6)) /
    Number(formatUnits(isBuy ? quote.outputRaw : inputRaw, decimals));
  const fee = formatUnits(quote.feeComponents.reduce((a,b)=>a+b,0n),isBuy ? 6 : decimals);
  return <div className="space-y-1.5 text-sm text-text-muted">
    <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 font-semibold tabular-nums">
      <span dir="ltr" className="whitespace-nowrap">1 {symbol} = {Number(price.toPrecision(6))} USDL</span>
      <span dir="ltr" className="whitespace-nowrap">Fee {fee} {input}</span>
    </div>
    {slippage>500 || quote.impactBps>1000 ? <p className="text-warning">High price risk. Check the minimum before placing this trade.</p> : null}
    {needsApproval && !permit ? <p dir="auto">{sequential ? `Confirm once to allow unlimited ${input} spending and place this trade.` : atomic ? 'Includes approval for this amount.' : `Approve unlimited ${input} spending once, then confirm the trade.`}</p> : null}
  </div>;
}
