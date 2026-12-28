'use client';
import { SpendHint, useSpendField } from '@/ui/providers/spend-limits';
import { formatUtc } from '@/utils/utc';
import { priceUnavailable } from '@/widgets/trading/transaction-controls/quote-refresh';
import { permissionText } from '@/widgets/trading/permit-preference';
import { displayCoinText } from '@/utils/coin-text';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { formatUnits } from 'viem';
import TradeToast from '@/widgets/trading/trade-toast';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { openAuthModal } from '@/shell/auth-modal-store';
import { Button, NoticeBar } from '@/ui/primitives';
import { TransactionStatus } from '@/widgets/trading/transaction-controls/transaction-status';
import { TradeSettingsPopover } from '@/widgets/trading/trade-settings-popover';
import { useTradePanel } from '@/widgets/trading/use-trade-panel';
import { plainTradeError } from '@/widgets/trading/trade-copy';
import { TradeMainAction, TradeQuoteNotices, actionLabel, AmountInput, BalanceRow, FeeFooter, PresetChip, TradePreview, TradeSidePair, OrderSummary, OrderTerms, presetAmountText, type TradeActionState, type TradeSide } from '@/widgets/trading/trade-panel-parts';
import type { TradePreset } from '../presets-store';
import { instantTradeEvent, readInstantTrade } from '../activity-tabs/instant-trade';
import type { TerminalCoinPreview } from '../terminal-navigation';

const EXECUTION_DEADLINE_SECONDS = 360;
const ARM_TIMEOUT_MS = 15_000;
/** Follows the `sidiora:terminal-instant-trade` window event ({ enabled }) dispatched by the activity tabs. */
export function useInstantTrade(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    setEnabled(readInstantTrade());
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === 'object' && detail !== null && typeof (detail as { enabled?: unknown }).enabled === 'boolean') setEnabled((detail as { enabled: boolean }).enabled);
    };
    window.addEventListener(instantTradeEvent, listener);
    return () => window.removeEventListener(instantTradeEvent, listener);
  }, []);
  return enabled;
}

/** Terminal quick button: the shared single-line preset chip at the card's tighter xs size. */
function QuickButton({ active, disabled, onClick, label, children }: { active: boolean; disabled?: boolean; onClick: () => void; label: string; children: string }) {
  return <PresetChip active={active} disabled={disabled} onClick={onClick} label={label} size="xs">{children}</PresetChip>;
}

export function QuickTradeQuoteNotice({ stale, cause, onRefresh }: { stale: boolean; cause?: 'aged' | 'moved'; onRefresh: () => void }) {
  return <TradeQuoteNotices priceMoved={stale} staleQuoteCause={cause} error={undefined} onRefresh={onRefresh} />;
}

interface Armed { side: TradeSide; amount: string; at: number }

/**
 * The terminal's buy / sell card. Every transaction step runs through
 * useTradePanel (the coin page TradePanel's own hook: approval, quote,
 * price protection, journey); this card only swaps the quick-amount row for the
 * active preset's values. With instant trade on, a quick button arms one
 * submission that fires through the same handleTrade call as the button
 * once the quote is executable.
 */
export function QuickTradeCard({ poolAddress, preset, onSlippageChange, initialSide, preview }: { initialSide?: TradeSide; poolAddress: string; preset: TradePreset; onSlippageChange: (bps: number) => void; preview?: TerminalCoinPreview | null }) {
  const instant = useInstantTrade();
  const snapshot = usePoolSnapshot(poolAddress);
  const t = useTradePanel({ poolAddress, buyPresets: instant ? preset.buyAmounts : undefined, snapshotReady: snapshot.status === 'success' && !!snapshot.data });
  // Apply the drawer choice once before paint. The panel owns subsequent tab changes.
  const { switchMode } = t;
  const openingSide = useRef(initialSide);
  useLayoutEffect(() => {
    if (openingSide.current === 'sell') switchMode(false);
    openingSide.current = undefined;
  }, [switchMode]);
  const side: TradeSide = t.isBuy ? 'buy' : 'sell';
  const tokenSymbol = displayCoinText(snapshot.data?.token?.symbol ?? preview?.symbol, snapshot.data?.pool.tokenAddress ?? preview?.tokenAddress ?? t.tokenAddress);
  const spendSymbol = t.isBuy ? 'USDL' : tokenSymbol;
  const [armed, setArmed] = useState<Armed | null>(null);
  const [instantNote, setInstantNote] = useState<string | null>(null);

  const { setSlippageBps } = t;
  useEffect(() => { setSlippageBps(preset.slippageBps); }, [preset.slippageBps, setSlippageBps]);

  const action: TradeActionState = !t.walletConnected
    ? { kind: 'connect' }
    : t.wrongNetwork
      ? { kind: 'switch-network', busy: t.switching }
      : !t.signedIn
        ? { kind: 'sign-in' }
        : t.deploymentUnavailable
          ? { kind: 'deployment-unavailable' }
          : t.isPending && !t.approveConfirming
            ? { kind: t.prompt === 'permit' ? 'permit' : 'confirming' }
          : t.insufficientBalance
            ? { kind: 'insufficient', assetSymbol: spendSymbol }
            : !t.hasAmount
              ? { kind: 'enter-amount' }
              : t.approveConfirming
                ? { kind: 'approving', assetSymbol: spendSymbol }
                : t.approvalError === priceUnavailable
                      ? { kind: 'quote-refresh' }
                    : t.quoteUnavailable
                      ? { kind: 'quote-pending' }
                      : { kind: 'ready', side, tokenSymbol };

  const withField = useSpendField(t.setAmount);
  const onAction = () => {
    if (action.kind === 'connect' || action.kind === 'sign-in') { openAuthModal('trade'); return; }
    if (action.kind === 'switch-network') { void t.switchToPaxeer(); return; }
    if (action.kind === 'quote-refresh') { t.retryQuote(); return; }
    void withField(t.handleTrade);
  };

  const handleTrade = t.handleTrade;
  const fired = useRef<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    if (armed.side !== side || t.amount !== armed.amount) { setArmed(null); return; }
    if (action.kind === 'ready') {
      const key = `${armed.at}`;
      if (fired.current === key) return;
      fired.current = key;
      setArmed(null);
      setInstantNote(null);
      void withField(handleTrade);
      return;
    }
    if (action.kind === 'quote-pending' || action.kind === 'enter-amount') return;
    setArmed(null);
    setInstantNote(`Instant trade paused: ${actionLabel(action).toLowerCase()}.`);
  }, [armed, side, t.amount, action.kind, handleTrade, spendSymbol, withField]);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => { setArmed(null); setInstantNote('Instant trade cancelled: no price within 15 seconds. Try again.'); }, ARM_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  useEffect(() => { if (!instant) setArmed(null); }, [instant]);

  const arm = (amount: string) => {
    setInstantNote(null);
    if (instant) setArmed({ side, amount, at: Date.now() });
  };
  const onBuyPreset = (amount: string) => {
    t.setAmount(amount);
    if (instant && t.tryInstantBuy?.(amount)) {
      setArmed(null);
      setInstantNote(null);
    } else arm(amount);
  };
  const onSellPreset = (pct: number) => {
    t.warmIntent?.();
    t.handleSellPct(pct);
    if (instant && t.tokenBalance !== null && t.tokenAddress !== null) arm(formatUnits((t.tokenBalance * BigInt(pct)) / 100n, t.tokenDecimals));
  };
  const changeSlippage = (bps: number) => { t.setSlippageBps(bps); onSlippageChange(bps); };

  const tradeReady = t.isConnected && t.signedIn;
  const minOutRaw = t.minOut ? BigInt(t.minOut) : null;
  const quoteLoading = t.hasAmount && !t.quote && !t.staleQuote && !t.approvalError && tradeReady;
  const fill = t.journeyState.completion?.fill;
  const result = !t.amount && fill?.isBuy === t.isBuy && fill.pool.toLowerCase() === poolAddress.toLowerCase()
    ? fill : undefined;
  const sellDisabled = t.tokenBalance === null || t.tokenBalance === 0n;

  return (
    <div className="relative" {...t.panelEvents}>
      <form aria-label="Quick trade" aria-busy={t.isPending || undefined} onSubmit={event => event.preventDefault()} className="flex min-w-0 flex-col gap-2 tabular-nums">
        <TradeSidePair
          side={side}
          onSwitch={next => { setArmed(null); t.switchMode(next === 'buy'); }}
          trailing={<TradeSettingsPopover slippageBps={t.slippageBps} onSlippageChange={changeSlippage} deadlineSeconds={EXECUTION_DEADLINE_SECONDS} spender={t.deployment?.spender ?? null} size="md" triggerVariant="ghost" />}
        />
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="sr-only">{t.isBuy ? 'Buy' : 'Sell'} {tokenSymbol}</legend>
          <AmountInput look="field" onBlur={t.hasAmount ? t.warmIntent : undefined} amount={t.amount} onChange={value => { setArmed(null); t.setAmount(value); }} inputDecimals={t.inputDecimals} inputSymbol={t.isBuy ? 'USDL' : tokenSymbol} errorCode={t.amountError} />
          {t.isBuy && <SpendHint amount={t.amount} set={t.setAmount} confirm={() => void withField(t.handleTrade, t.amount)} disabled={action.kind !== 'ready'} />}
          {t.isBuy ? (
            <div role="group" aria-label="Preset USDL amounts" className="grid grid-cols-4 gap-2"
              onPointerDown={t.warmIntent} onFocus={t.warmIntent}>
              {preset.buyAmounts.map((amount, index) => (
                <QuickButton key={`${index}-${amount}`} active={t.amount === amount} onClick={() => onBuyPreset(amount)} label={`${instant ? 'Instant buy' : 'Set'} ${amount} USDL`}>{presetAmountText(amount)}</QuickButton>
              ))}
            </div>
          ) : (
            <div role="group" aria-label="Preset sell portions" className="grid grid-cols-4 gap-2">
              {preset.sellPercents.map((pct, index) => (
                <QuickButton key={`${index}-${pct}`} active={false} disabled={sellDisabled} onClick={() => onSellPreset(pct)} label={`${instant ? 'Instant sell' : 'Set'} ${pct}% of your coins`}>{`${pct}%`}</QuickButton>
              ))}
            </div>
          )}
          {instant ? (
            <p className="flex items-center gap-1 text-sm text-warning"><Zap aria-hidden="true" className="size-icon-md shrink-0" />Instant trade is on: quick buttons trade right away.</p>
          ) : null}
          {tradeReady ? (
            <BalanceRow side={side} usdlBalance={t.usdlBalance} tokenBalance={t.tokenBalance} tokenDecimals={t.tokenDecimals} tokenSymbol={tokenSymbol} error={t.balanceError} onMax={t.handleMax} />
          ) : null}
        </fieldset>

        {tradeReady && (result || !t.quote ? (
          <OrderSummary fill={result} side={side} symbol={tokenSymbol} loading={quoteLoading} />
        ) : (
          <>
            <TradePreview side={side} tokenSymbol={tokenSymbol} tokenDecimals={t.tokenDecimals} outputRaw={t.quote.outputRaw} minOutRaw={minOutRaw} impactBps={t.quote.impactBps} quoteAge={t.quoteAge} loading={quoteLoading} />
            <OrderTerms quote={t.quote} decimals={t.tokenDecimals} symbol={tokenSymbol} slippage={t.slippageBps} needsApproval={t.needsApproval} permit={t.permit} atomic={t.atomic} sequential={t.sequential} />
          </>
        ))}

        <div role="status" aria-live="polite" className="flex flex-col gap-2 empty:hidden">
          {armed ? <NoticeBar tone="info" surface={1}>Getting a price for {armed.amount} {armed.side === 'buy' ? 'USDL' : tokenSymbol}...</NoticeBar> : null}
          {instantNote ? <NoticeBar tone="warning" surface={1} onDismiss={() => setInstantNote(null)}>{instantNote}</NoticeBar> : null}
          {t.switchError ? <NoticeBar tone="danger" surface={1} wrap>{plainTradeError(t.switchError)}</NoticeBar> : null}
          {tradeReady && t.balanceError ? (
            <NoticeBar tone="warning" surface={1} wrap action={<Button size="sm" variant="secondary" onClick={t.refreshBalances}>Retry</Button>}>Your balance can&apos;t load right now.{t.balanceTimestamp !== undefined ? ` Showing your balance from ${formatUtc(t.balanceTimestamp)}.` : ''}</NoticeBar>
          ) : null}
          <QuickTradeQuoteNotice stale={!!t.staleQuote && !t.quote} cause={t.staleQuoteCause} onRefresh={t.retryQuote} />
          {t.approvalError ? (
            <div className="flex items-center justify-between gap-2 text-sm text-text-muted">
              {t.approvalError === priceUnavailable ? t.approvalError : plainTradeError(t.approvalError)}
              <Button size="md" variant="secondary" className="shrink-0" onClick={t.retryQuote}>
                {t.approvalError === priceUnavailable ? 'Try again' : 'Refresh'}
              </Button>
            </div>
          ) : t.poolInspectionPending ? (
            <NoticeBar surface={1} wrap action={<Button size="sm" variant="secondary" disabled onClick={t.retryQuote}>Refresh</Button>}>Loading...</NoticeBar>
          ) : null}
        </div>

        <TradeMainAction
          onIntent={action.kind === 'connect' || action.kind === 'sign-in' ? undefined : t.warmIntent}
          state={action}
          side={side}
          size={initialSide ? 'lg' : 'md'}
          onClick={onAction}
        />
        {t.permit && t.needsApproval && <p className="text-xs text-text-muted">{t.prompt === 'order' || t.permitReady ? 'Permit signed. Confirm the sale in your wallet.' : permissionText(tokenSymbol, t.amount, t.exactPermits)}</p>}
        <FeeFooter feePercent={t.feePercent} slippageBps={t.slippageBps} feeComponentsRaw={t.feeAmt} />
        <TransactionStatus journey={t.journey} state={t.journeyState} compact />
      </form>

      {t.toastData ? (
        <TradeToast
          quick
          tokenAsset={{ address: snapshot.data?.pool.tokenAddress ?? '', symbol: snapshot.data?.token?.symbol }}
          data={{ ...t.toastData, tokenName: tokenSymbol, inputSymbol: t.toastData.type === 'buy' ? 'USDL' : tokenSymbol, outputSymbol: t.toastData.type === 'buy' ? tokenSymbol : 'USDL' }}
          onDismiss={() => t.setToastData(null)}
        />
      ) : null}
    </div>
  );
}
