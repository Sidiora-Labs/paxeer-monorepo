'use client';

import { permissionText } from '@/widgets/trading/permit-preference';
import { displayCoinText } from '@/utils/coin-text';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUnits, parseUnits } from 'viem';
import TradeToast from './trade-toast';
import SharePnlModal from '@/widgets/pnl/share-pnl-modal';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useTokenMetadata } from '@/hooks/market/use-token-metadata';
import { statsSpotPrice } from '@/core/market/pool-stats-display';
import { openAuthModal } from '@/shell/auth-modal-store';
import { X } from 'lucide-react';
import { Button, IconButton, NoticeBar } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatTokenAmount, shortAddress } from '@/utils/format';
import type { PoolStats } from '@/core/market/use-stats-batch';
import { type QuoteEnvelope } from './transaction-controls/domain';
import { TransactionStatus } from './transaction-controls/transaction-status';
import type { JourneyState } from './transaction-controls/runtime';
import { TradeSettingsPopover } from './trade-settings-popover';
import { useTradePanel } from './use-trade-panel';
import { plainTradeError } from './trade-copy';
import {
  TradeSidePair,
  AmountInput,
  ShareChips,
  BalanceLine,
  QuickAmounts,
  TradePreview,
  OrderTerms,
  TradeMainAction,
  TradeQuoteNotices,
  quoteActionState,
  FeeLine,
  SharePnlButton,
  convertByPrice,
  type TradeActionState,
  type TradeSide,
} from './trade-panel-parts';

interface TradePanelProps {
  poolAddress: string;
  /**
   * 'rail' is the desktop card; 'section' is a section of a card that draws the edge, corners and surface (the
   * coin page's side card), so the panel keeps only the section padding; 'sheet' sits in the phone sheet, which
   * draws the surface and the side padding.
   */
  presentation?: 'rail' | 'section' | 'sheet';
  /** Closes the phone sheet; drawn beside the settings control. */
  onClose?: () => void;
}

const EXECUTION_DEADLINE_SECONDS = 360;

export function useAlternateTradeAmount(toNative: (text: string) => string | null, setAmount: (text: string) => void) {
  const [altText, setAltText] = useState('');
  const invalid = altText !== '' && toNative(altText) === null;
  const change = (text: string) => {
    setAltText(text);
    setAmount(text === '' ? '' : (toNative(text) ?? 'invalid alternate amount'));
  };
  return { altText, setAltText, invalid, change };
}

const UINT = /^(0|[1-9][0-9]{0,77})$/;
const USDL_TO_WAD = 10n ** 12n;

/**
 * The pool's constant-product curve as the stats row describes it: the coins the pool still holds (total supply minus
 * circulating supply under `supply_minus_pool_reserve_v1`) and the effective USDL reserve (spot price x those coins,
 * which is the virtual plus the real USDL). Null when the row does not carry what the curve needs.
 */
export interface TradeCurve { tokenReserveRaw: bigint; effectiveUsdlWad: bigint; realUsdlRaw: bigint | null }

export function tradeCurve(stats: PoolStats | null | undefined, tokenDecimals: number): TradeCurve | null {
  if (!stats || !Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 77) return null;
  const { spotPriceWad, totalSupplyRaw, circulatingSupplyRaw, circulationModel, realUsdlBalanceRaw } = stats;
  if (circulationModel !== 'supply_minus_pool_reserve_v1') return null;
  if (typeof spotPriceWad !== 'string' || !UINT.test(spotPriceWad) || typeof totalSupplyRaw !== 'string' || !UINT.test(totalSupplyRaw)
    || typeof circulatingSupplyRaw !== 'string' || !UINT.test(circulatingSupplyRaw)) return null;
  const tokenReserveRaw = BigInt(totalSupplyRaw) - BigInt(circulatingSupplyRaw);
  const effectiveUsdlWad = BigInt(spotPriceWad) * tokenReserveRaw / 10n ** BigInt(tokenDecimals);
  if (tokenReserveRaw <= 0n || effectiveUsdlWad <= 0n) return null;
  const realUsdlRaw = typeof realUsdlBalanceRaw === 'string' && UINT.test(realUsdlBalanceRaw) ? BigInt(realUsdlBalanceRaw) : null;
  return { tokenReserveRaw, effectiveUsdlWad, realUsdlRaw };
}

/**
 * Output of `inputRaw` along the curve before fees: coins for USDL on a buy (always less than the coins the pool
 * holds), USDL for coins on a sell (never more than the real USDL the pool can pay out).
 */
export function curveOutputRaw(curve: TradeCurve, inputRaw: bigint, isBuy: boolean): bigint {
  if (inputRaw <= 0n) return 0n;
  if (isBuy) {
    const inWad = inputRaw * USDL_TO_WAD;
    return curve.tokenReserveRaw * inWad / (curve.effectiveUsdlWad + inWad);
  }
  const outRaw = curve.effectiveUsdlWad * inputRaw / (curve.tokenReserveRaw + inputRaw) / USDL_TO_WAD;
  return curve.realUsdlRaw !== null && outRaw > curve.realUsdlRaw ? curve.realUsdlRaw : outRaw;
}

/** Input needed for `outputRaw` along the curve before fees; null when the pool cannot pay that much out. */
export function curveInputRaw(curve: TradeCurve, outputRaw: bigint, isBuy: boolean): bigint | null {
  if (outputRaw <= 0n) return 0n;
  if (isBuy) {
    if (outputRaw >= curve.tokenReserveRaw) return null;
    const inWad = ceilDiv(curve.effectiveUsdlWad * outputRaw, curve.tokenReserveRaw - outputRaw);
    return ceilDiv(inWad, USDL_TO_WAD);
  }
  const outWad = outputRaw * USDL_TO_WAD;
  if (outWad >= curve.effectiveUsdlWad || (curve.realUsdlRaw !== null && outputRaw > curve.realUsdlRaw)) return null;
  return ceilDiv(curve.tokenReserveRaw * outWad, curve.effectiveUsdlWad - outWad);
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

function parseAmountRaw(text: string, decimals: number): bigint | null {
  if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isInteger(decimals) || decimals < 0) return null;
  const fraction = text.split('.')[1] ?? '';
  if (fraction.length > decimals) return null;
  try { return parseUnits(text, decimals); } catch { return null; }
}

/**
 * The estimate under the amount: hidden while the amount shows an error, quoted along the curve and formatted.
 * In the alternate unit it restates the amount that will be sent.
 */
export function tradeAmountHint({ amount, displayValue, errorCode, unit, isBuy, curve, inputDecimals, tokenDecimals, nativeUnit, altUnit }: {
  amount: string; displayValue: string; errorCode: string | undefined; unit: 'native' | 'alt'; isBuy: boolean; curve: TradeCurve | null;
  inputDecimals: number; tokenDecimals: number; nativeUnit: string; altUnit: string;
}): string | null {
  if (errorCode || displayValue.trim() === '') return null;
  const inputRaw = parseAmountRaw(amount, inputDecimals);
  if (inputRaw === null || inputRaw <= 0n) return null;
  if (unit === 'alt') return `≈ ${formatTokenAmount(inputRaw, inputDecimals)} ${nativeUnit}`;
  if (!curve) return null;
  const outputRaw = curveOutputRaw(curve, inputRaw, isBuy);
  if (outputRaw <= 0n) return null;
  const decimals = isBuy ? tokenDecimals : 6;
  return `≈ ${formatTokenAmount(floorForDisplay(outputRaw, decimals), decimals)} ${altUnit}`;
}

const COMPACT_LIMITS = [10n ** 12n, 10n ** 9n, 10n ** 6n, 10n ** 3n];

/** Rounds an estimate down to the digits the display keeps, so the shown amount never exceeds what the curve gives. */
function floorForDisplay(raw: bigint, decimals: number): bigint {
  const one = 10n ** BigInt(decimals);
  const limit = COMPACT_LIMITS.find(step => raw / one >= step);
  const unit = limit !== undefined ? limit * one / 100n : decimals > 4 ? 10n ** BigInt(decimals - 4) : 1n;
  const floored = unit > 1n ? raw - raw % unit : raw;
  return floored > 0n ? floored : raw;
}

export function tradePreviewState({ validAmount, tradeReady, quote, staleQuote, approvalError, signedIn, deploymentUnavailable }: {
  validAmount: boolean; tradeReady: boolean; quote: QuoteEnvelope | undefined; staleQuote: QuoteEnvelope | undefined;
  approvalError: string | null | undefined; signedIn: boolean; deploymentUnavailable: boolean;
}) {
  return { loading: validAmount && !quote && !staleQuote && !approvalError && tradeReady, showError: !!approvalError && (signedIn || !deploymentUnavailable) };
}

/** The recent-trades strip shows only when it has rows or something to report. */
export function hasTradeHistory(state: Pick<JourneyState, 'attempts' | 'integrityError' | 'storageError' | 'replacement'>): boolean {
  return state.attempts.length > 0 || !!(state.integrityError || state.storageError || state.replacement);
}

function OrderSummary({ fill, symbol, loading, side }: {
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
      <dl aria-live="polite" className="space-y-1.5 rounded-sm bg-surface-2 p-2.5 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="text-text-muted">{label}</dt>
            <dd className="font-bold text-text tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex justify-between text-xs text-text-muted">
        <span>{fill ? 'Trade confirmed' : 'Price per ' + symbol}</span>
        <span>Fee {fill ? amount(fill.feeRaw, fill.feeAsset.decimals) + ' ' + input : '—'}</span>
      </div>
    </>
  );
}

export default function TradePanel({ poolAddress, presentation = 'rail', onClose }: TradePanelProps) {
  const t = useTradePanel({ poolAddress });
  const snapshot = usePoolSnapshot(poolAddress);
  // The coin page header reads the same entry, so the balance line's coin icon costs no extra request there.
  const coinImage = useTokenMetadata(snapshot.data?.pool.tokenAddress ?? null);
  const pnlSnapshotId = t.pnlSnapshotId;
  const side: TradeSide = t.isBuy ? 'buy' : 'sell';

  const tokenSymbol = displayCoinText(snapshot.data?.token?.symbol, snapshot.data?.pool.tokenAddress ?? t.tokenAddress);
  const spendSymbol = t.isBuy ? 'USDL' : tokenSymbol;
  const nativeUnit = t.isBuy ? 'USDL' : tokenSymbol;
  const altUnit = t.isBuy ? tokenSymbol : 'USDL';

  // PoolStats.spotPriceWad as an exact decimal USDL price; the unit toggle stays disabled before the first trade (null price).
  const lastPrice = statsSpotPrice(snapshot.data?.stats ?? null).value;
  const priceUsable = typeof lastPrice === 'string' && /^\d+(?:\.\d+)?$/.test(lastPrice) && /[1-9]/.test(lastPrice);
  const chainMetadataReady = t.tokenAddress !== null;
  const unitToggleDisabledReason = !chainMetadataReady
    ? 'Loading...'
    : !priceUsable
      ? 'Available after the first trade'
      : null;

  // Estimates follow the pool's curve; the token scale is the chain's once known, else the verified snapshot scale.
  const stats = snapshot.data?.stats ?? null;
  const snapshotToken = snapshot.data?.token ?? null;
  const curveDecimals = chainMetadataReady ? t.tokenDecimals : snapshotToken?.decimalsQuality === 'verified' ? snapshotToken.decimals : null;
  const curve = useMemo(() => (priceUsable && curveDecimals !== null ? tradeCurve(stats, curveDecimals) : null), [priceUsable, stats, curveDecimals]);

  const [unit, setUnit] = useState<'native' | 'alt'>('native');
  const toNative = useCallback((text: string) => {
    if (!priceUsable || !lastPrice) return null;
    if (!curve) return convertByPrice(text, lastPrice, t.isBuy ? 'token' : 'usdl', t.inputDecimals);
    const wanted = parseAmountRaw(text, t.isBuy ? t.tokenDecimals : 6);
    const needed = wanted === null ? null : curveInputRaw(curve, wanted, t.isBuy);
    return needed === null ? null : formatUnits(needed, t.inputDecimals);
  }, [priceUsable, lastPrice, curve, t.isBuy, t.inputDecimals, t.tokenDecimals]);
  const alternate = useAlternateTradeAmount(toNative, t.setAmount);
  const { altText, setAltText } = alternate;
  const toAlt = useCallback((text: string) => {
    if (!priceUsable || !lastPrice) return null;
    if (!curve) return convertByPrice(text, lastPrice, t.isBuy ? 'usdl' : 'token', t.isBuy ? t.tokenDecimals : 6);
    const input = parseAmountRaw(text, t.inputDecimals);
    return input === null ? null : formatUnits(curveOutputRaw(curve, input, t.isBuy), t.isBuy ? t.tokenDecimals : 6);
  }, [priceUsable, lastPrice, curve, t.isBuy, t.inputDecimals, t.tokenDecimals]);

  useEffect(() => { setUnit('native'); setAltText(''); }, [t.isBuy, poolAddress]);
  useEffect(() => { if (unit === 'alt' && t.amount === '' && altText !== '') setAltText(''); }, [unit, t.amount, altText]);
  useEffect(() => { if (unit === 'alt' && unitToggleDisabledReason) { setUnit('native'); setAltText(''); } }, [unit, unitToggleDisabledReason]);

  const tradeReady = t.isConnected && t.signedIn;
  const onAmountChange = (text: string) => {
    if (unit === 'native') { t.setAmount(text); return; }
    alternate.change(text);
  };
  const syncAltFromNative = (native: string) => { if (unit === 'alt') setAltText(native === '' ? '' : (toAlt(native) ?? '')); };
  const onPreset = (preset: string) => { t.setAmount(preset); syncAltFromNative(preset); };
  const onMax = () => {
    t.handleMax();
    const balance = t.isBuy ? t.usdlBalance : t.tokenBalance;
    if (balance !== null) syncAltFromNative(formatUnits(balance, t.inputDecimals));
  };
  const onBuyShare = (pct: number) => {
    if (pct === 100) { onMax(); return; }
    if (t.usdlBalance === null) return;
    const native = formatUnits((t.usdlBalance * BigInt(pct)) / 100n, t.inputDecimals);
    t.setAmount(native);
    syncAltFromNative(native);
  };
  const onSellPct = (pct: number) => {
    t.handleSellPct(pct);
    if (t.tokenBalance !== null) syncAltFromNative(formatUnits((t.tokenBalance * BigInt(pct)) / 100n, t.tokenDecimals));
  };
  const cycleUnit = () => {
    if (unit === 'native') { setAltText(t.amount === '' ? '' : (toAlt(t.amount) ?? '')); setUnit('alt'); }
    else { if (alternate.invalid) t.setAmount(''); setUnit('native'); setAltText(''); }
  };

  const alternateInvalid = unit === 'alt' && alternate.invalid;
  const validAmount = t.hasAmount && !alternateInvalid;
  const displayValue = unit === 'native' ? t.amount : altText;
  const displayUnit = unit === 'native' ? nativeUnit : altUnit;
  const amountErrorCode = alternateInvalid ? 'invalid_decimal' : t.amountError;
  const hint = useMemo(() => tradeAmountHint({
    amount: t.amount, displayValue, errorCode: amountErrorCode, unit, isBuy: t.isBuy, curve,
    inputDecimals: t.inputDecimals, tokenDecimals: curveDecimals ?? t.tokenDecimals, nativeUnit, altUnit,
  }), [t.amount, displayValue, amountErrorCode, unit, t.isBuy, curve, t.inputDecimals, t.tokenDecimals, curveDecimals, nativeUnit, altUnit]);

  const action: TradeActionState = !t.walletConnected
    ? { kind: 'connect' }
    : t.wrongNetwork
      ? { kind: 'switch-network', busy: t.switching }
      : !t.signedIn
        ? { kind: 'sign-in' }
        : t.deploymentUnavailable
          ? { kind: 'deployment-unavailable' }
          : t.insufficientBalance
            ? { kind: 'insufficient', assetSymbol: spendSymbol }
            : !validAmount
              ? { kind: 'enter-amount' }
              : t.approveConfirming
                ? { kind: 'approving', assetSymbol: spendSymbol }
                : t.isPending
                  ? { kind: t.prompt === 'permit' ? 'permit' : 'confirming' }
                    : quoteActionState({ ...t, side, tokenSymbol });

  const completion = t.journeyState.completion;
  const [dismissed, setDismissed] = useState<string>();
  useEffect(() => {
    if (t.amount) setDismissed(completion?.attempt.txHash);
  }, [t.amount, completion?.attempt.txHash]);
  const result = !t.amount && completion && completion.attempt.txHash !== dismissed &&
    completion.fill.isBuy === t.isBuy && completion.fill.pool.toLowerCase() === poolAddress.toLowerCase()
    ? completion.fill : undefined;
  const onAction = () => {
    if (action.kind === 'connect' || action.kind === 'sign-in') { openAuthModal('trade'); return; }
    if (action.kind === 'switch-network') { void t.switchToPaxeer(); return; }
    if (action.kind === 'quote-refresh') { t.retryQuote(); return; }
    if (!alternateInvalid) {
      void t.handleTrade();
    }
  };

  const minOutRaw = t.minOut ? BigInt(t.minOut) : null;
  const preview = tradePreviewState({ ...t, validAmount, tradeReady });
  const quoteLoading = preview.loading;
  const hasHistory = hasTradeHistory(t.journeyState) || !!t.journeyState.batch;
  const reviewError = preview.showError && !t.journeyState.integrityError && !t.journeyState.storageError
    ? t.approvalError : undefined;

  return (
    <>
      <form
        aria-label="Trade"
        aria-busy={t.isPending || undefined}
        onSubmit={event => event.preventDefault()}
        className={cn('space-y-2', presentation === 'rail' && 'rounded-lg border border-surface-2 bg-surface-1 p-3', presentation === 'section' && 'p-4')}
      >
        <TradeSidePair
          side={side}
          onSwitch={next => t.switchMode(next === 'buy')}
          trailing={(
            <>
              <TradeSettingsPopover slippageBps={t.slippageBps} onSlippageChange={t.setSlippageBps} deadlineSeconds={EXECUTION_DEADLINE_SECONDS} spender={t.deployment?.spender ?? null} size="md" triggerVariant="ghost" />
              {onClose ? <IconButton label="Close trade drawer" icon={<X />} variant="ghost" size="md" onClick={onClose} /> : null}
            </>
          )}
        />

        <div className="space-y-2">
          <fieldset className="min-w-0 space-y-2 p-0 border-0">
            <legend className="sr-only">{t.isBuy ? 'Buy' : 'Sell'} {tokenSymbol}</legend>

            <AmountInput
              look="field"
              currencySign={displayUnit === 'USDL' ? '$' : null}
              amount={displayValue}
              onChange={onAmountChange}
              inputDecimals={t.inputDecimals}
              inputSymbol={nativeUnit}
              unitLabel={displayUnit}
              onCycleUnit={cycleUnit}
              unitToggleDisabledReason={unitToggleDisabledReason}
              errorCode={amountErrorCode}
              hint={hint}
            />

            {/* Buy takes 25, 50 or 100 percent of the USDL balance; sell has its one row of percent chips here. */}
            <ShareChips
              side={side}
              balance={tradeReady ? (t.isBuy ? t.usdlBalance : t.tokenBalance) : null}
              decimals={t.isBuy ? t.inputDecimals : t.tokenDecimals}
              amount={t.amount}
              unit={spendSymbol}
              onSelect={t.isBuy ? onBuyShare : onSellPct}
            />

            <BalanceLine
              side={side}
              available={tradeReady}
              usdlBalance={t.usdlBalance}
              tokenBalance={t.tokenBalance}
              tokenDecimals={t.tokenDecimals}
              tokenSymbol={tokenSymbol}
              tokenLogo={coinImage.data?.images?.logo ?? null}
              error={t.balanceError}
              onMax={onMax}
            />
          </fieldset>


          {tradeReady && (result || !t.quote ? (
            <OrderSummary fill={result} symbol={tokenSymbol} loading={quoteLoading} side={side} />
          ) : (
            <>
              <TradePreview
                side={side}
                tokenSymbol={tokenSymbol}
                tokenDecimals={t.tokenDecimals}
                outputRaw={t.quote.outputRaw}
                minOutRaw={minOutRaw}
                impactBps={t.quote.impactBps}
                quoteAge={t.quoteAge}
                loading={quoteLoading}
              />
              <OrderTerms quote={t.quote} decimals={t.tokenDecimals} symbol={tokenSymbol} slippage={t.slippageBps} needsApproval={t.needsApproval} permit={t.permit} atomic={t.atomic} sequential={t.sequential} />
            </>
          ))}
        </div>

        <TradeMainAction state={action} side={side} onClick={onAction} size={presentation === 'sheet' ? 'lg' : 'md'} />

        {t.permit && t.needsApproval && (
          <p className="text-xs text-text-muted" role="status">
            {t.prompt === 'order' || t.permitReady ? 'Permit signed. Confirm the sale in your wallet.'
              : permissionText(tokenSymbol, t.amount, t.exactPermits)}
          </p>
        )}
        <FeeLine feePercent={t.feePercent} slippageBps={t.slippageBps} />

        {tradeReady && !hasHistory ? <TransactionStatus journey={t.journey} state={t.journeyState} recoveryOnly /> : null}
        <div role="status" aria-live="polite" className="space-y-2 empty:hidden">
            {t.switchError ? <NoticeBar tone="danger" surface={1} wrap>{plainTradeError(t.switchError)}</NoticeBar> : null}
            {tradeReady && t.balanceError ? (
              <NoticeBar tone="warning" surface={1} wrap action={<Button size="sm" variant="secondary" onClick={t.refreshBalances}>Retry</Button>}>
                Your balance can&apos;t load right now.{t.balanceTimestamp !== undefined ? ` Showing your balance from ${new Date(t.balanceTimestamp).toLocaleTimeString()}.` : ''}
              </NoticeBar>
            ) : null}
            {/* A missing trading deployment is already the action button's state once the viewer can trade; before that it is noise in the rail. */}
            <TradeQuoteNotices priceMoved={t.priceMoved} staleQuoteCause={t.staleQuoteCause} error={tradeReady ? undefined : reviewError} onRefresh={t.retryQuote} />
        </div>
        {hasHistory ? <TransactionStatus journey={t.journey} state={t.journeyState} compact /> : null}

        {t.isBuy ? <QuickAmounts amount={t.amount} unit="USDL" onSelect={onPreset} /> : null}

        {tradeReady && reviewError ? (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-sm bg-danger-soft px-2.5 py-2 text-xs text-danger">
            {plainTradeError(reviewError)}
            <button type="button" className="font-bold" onClick={t.retryQuote}>Refresh</button>
          </div>
        ) : tradeReady ? (
          <details className="group rounded-sm bg-surface-2 text-xs text-text-muted">
            <summary className="cursor-pointer select-none px-2.5 py-2 font-bold text-text-muted transition-colors duration-fast hover:text-text">Details</summary>
            <div className="space-y-1.5 px-2.5 pb-2.5">
              {t.quote ? (
                <>
                  <p className="tabular-nums">Price from {t.quoteAge}s ago, good until {new Date(t.quote.expiresAt).toLocaleTimeString()} (block {t.quote.blockHeight.toString()})</p>
                  <p className="tabular-nums">Raw amounts: receive {t.quote.outputRaw.toString()}, fees {t.feeAmt ?? '—'}, minimum {t.minOut ?? '—'}</p>
                </>
              ) : (
                <p>No price yet</p>
              )}
              <p>Trade expires {EXECUTION_DEADLINE_SECONDS} seconds after pricing. Approved contract {t.deployment?.spender ? shortAddress(t.deployment.spender) : '—'}.</p>
              <ul aria-label="Trading limits" className="list-none space-y-0.5 p-0">
                {t.restrictions.map(restriction => <li key={restriction}>{restriction}</li>)}
              </ul>
            </div>
          </details>
        ) : null}


        {tradeReady && t.address && t.canShare ? (
          <SharePnlButton
            tokenName={tokenSymbol}
            state={t.mintState.kind}
            errorMessage={t.mintState.kind === 'error' ? t.mintState.message : undefined}
            onClick={t.handleSharePnl}
          />
        ) : null}
      </form>

      {t.toastData && t.toastData.txHash !== completion?.attempt.txHash ? (
        <TradeToast
          tokenAsset={{ address: snapshot.data?.pool.tokenAddress ?? '', symbol: snapshot.data?.token?.symbol }}
          data={{
            ...t.toastData,
            tokenName: tokenSymbol,
            inputSymbol: t.toastData.type === 'buy' ? 'USDL' : tokenSymbol,
            outputSymbol: t.toastData.type === 'buy' ? tokenSymbol : 'USDL',
          }}
          onDismiss={() => t.setToastData(null)}
          onShare={t.address && tradeReady && t.canShare ? t.handleSharePnl : undefined}
          sharing={t.mintState.kind === 'minting'}
          shareError={t.mintState.kind === 'error' ? plainTradeError(t.mintState.message, "Couldn't create your card, try again") : null}
        />
      ) : null}


      {t.mintState.kind === 'ready' && pnlSnapshotId ? (
        <SharePnlModal
          snapshotId={pnlSnapshotId}
          preview={t.mintState.preview}
          owner={t.mintState.owner}
          error={t.mintState.error}
          onClose={t.resetPnlMint}
          onSelection={(fields, includeWallet, expiresAt) => t.selectPnlFields(pnlSnapshotId, fields, includeWallet, expiresAt)}
          onPublish={t.publishPnlCard}
          onRefresh={t.refreshPnlCard}
          onRevoke={t.revokePnlCard}
        />
      ) : null}
    </>
  );
}
