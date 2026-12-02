'use client';

/**
 * Swap (tab root). Owns every swap hook and publishes them as the swap session that the swap-review sheet (review
 * and result pages) reads. Phone: the form, the header slippage chip, the pinned button with its amount chip row and
 * the three bottom sheets (token chooser, slippage, quote explanation). Desktop: a wide page through `TwoColumn`,
 * the chart panel at the start and the 480 card at the end (above the chart below 1024); the card carries the 32
 * settings gear (slippage popover), the legs, the quote line and the 48 main button as its last row; the token
 * chooser is a 420 dialog.
 *
 * Data fetching stays in the focused hooks:
 * - {@link useHeldTokens}         — pay-side list (cached portfolio)
 * - {@link useOutputTokenCatalogue} — receive-side list (catalogue + launchpad merge)
 * - {@link useSwapBalances}       — from/to balances
 * - {@link useSwapQuoteSelection} — debounced quotes and the frozen approval
 * - {@link useSwapExecution}      — the journaled execution
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { JsonRpcProvider } from 'ethers';
import { Settings, SlidersHorizontal } from 'lucide-react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { getActiveRpcUrl } from '@/lib/constants';
import { setSwapNetwork, SWAP_READ_PATHS } from '@/lib/swap/network';
import { SwapQuoteSkeleton } from '@/components/ui/Skeletons';
import { Button, Chip, Notice } from '@/components/ui';
import { usePaxPriceQuery } from '@/lib/queries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import {
  validateSlippageBps,
  validateSpendableBalance,
  validateSwapQuote,
  validateTokenAmount,
} from '@/lib/txValidation';
import { SWAP_TOKENS, DEFAULT_SLIPPAGE_BPS, type SwapToken } from '@/lib/swap';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { TwoColumn } from '@/widgets/shell/desktop/TwoColumn';
import { FOCUS, HAIRLINE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useInterface } from '@/theme/interface';
import { SwapChartPanel } from './SwapChartPanel';
import { takePaletteCloser } from './palette';
import { parseAmountToWei, supportedTokenDecimals } from './util';
import { SwapForm } from './SwapForm';
import { SwapInfoSheet } from './SwapInfoSheet';
import { SwapLegList } from './SwapLegList';
import { SwapSlippageSheet } from './SwapSlippageSheet';
import { sameToken, TokenChooserSheet, type ChooserSide } from './TokenChooserSheet';
import { signReviewedSwap } from './swap-signing-adapter';
import { formatTokenAmount } from './swapFormat';
import { swapButtonState } from './swapButtonState';
import { fill } from './wording';
import { useLocale } from '@/providers/LocaleProvider';
import { publishSwapSession, type InfoTopic, type SwapSession } from './swapSession';
import { useHeldTokens } from './useHeldTokens';
import { useOutputTokenCatalogue } from './useOutputTokens';
import { useSwapBalances } from './useSwapBalances';
import { useSwapQuoteSelection } from './useSwapQuoteSelection';
import { useSwapExecution } from './useSwapExecution';

export interface SwapWidgetProps {
  onPaxscan?: (path?: string) => void;
}

export function SwapWidget(props: SwapWidgetProps) {
  const wallet = useWallet();
  const endpoint = getActiveRpcUrl();
  const chainId = wallet.chainId;
  const network = useMemo(() => {
    if (wallet.status !== 'ready' || chainId === null) return null;
    return {
      chainId,
      endpoint,
      indexerUrl: SWAP_READ_PATHS.indexerUrl,
      metadataUrl: SWAP_READ_PATHS.metadataUrl,
    };
  }, [wallet.status, chainId, endpoint]);
  const [configured, setConfigured] = useState<typeof network>(null);
  useEffect(() => {
    if (!network) return;
    const provider = new JsonRpcProvider(network.endpoint, network.chainId, {
      staticNetwork: true,
    });
    setSwapNetwork({ ...network, provider });
    setConfigured(network);
    return () => provider.destroy();
  }, [network]);
  if (!network || configured !== network) return <SwapQuoteSkeleton />;
  return <ConnectedSwapWidget {...props} />;
}

const OVERLAY = { chooser: 'token-chooser', slippage: 'slippage', explain: 'explain' } as const;

function ConnectedSwapWidget(_props: SwapWidgetProps) {
  const shell = useShell();
  const t = useLocale().t.swap;
  const { activeAccount } = useWalletState();
  const recipient = activeAccount?.address;
  const online = useOnlineStatus();

  const [fromToken, setFromToken] = useState<SwapToken>(SWAP_TOKENS[0]);
  const [toToken, setToToken] = useState<SwapToken>(SWAP_TOKENS[2]); // USDC default
  const [fromAmount, setFromAmount] = useState('');
  const [slippageBps, setSlippageBps] = useState(DEFAULT_SLIPPAGE_BPS);
  const [preflightError, setPreflightError] = useState('');
  const [frozen, setFrozen] = useState<SwapSession['frozen']>(null);
  const [sessionSwap, setSessionSwap] = useState(false);
  const [signing, setSigning] = useState(false);
  const [refreezing, setRefreezing] = useState(false);
  const [pendingReview, setPendingReview] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [amountFocused, setAmountFocused] = useState(false);
  const [chipsFocused, setChipsFocused] = useState(false);
  const chips = useRef<HTMLDivElement>(null);
  const [chooserSide, setChooserSide] = useState<ChooserSide>('pay');
  const [infoTopic, setInfoTopic] = useState<InfoTopic>('impact');
  const [rateInverted, setRateInverted] = useState(false);
  const closers = useRef<Partial<Record<string, () => void>>>({});
  const desktop = useInterface() === 'desktop';
  const gear = useRef<HTMLButtonElement>(null);

  const balances = useSwapBalances(recipient, fromToken, toToken);
  const paxBalances = useSwapBalances(recipient, SWAP_TOKENS[0], toToken);
  const { data: paxPrice } = usePaxPriceQuery();
  const heldTokens = useHeldTokens(recipient);
  const outputCatalogue = useOutputTokenCatalogue();
  const selection = useSwapQuoteSelection({
    fromToken,
    toToken,
    fromAmount,
    slippageBps,
    recipient,
  });
  const { quotes, approval, openApproval, closeApproval } = selection;
  const execution = useSwapExecution();

  const reviewOpen = shell.location.sheets.some((sheet) => sheet.some((frame) => frame.route.name === 'swap-review'));
  const overlay = shell.location.overlay;

  // ── Overlays (bottom sheets keep the URL; the shell holds their history entry) ──
  const openOverlay = useCallback(
    (id: string) => {
      closers.current[id] = shell.openOverlay(id);
    },
    [shell]
  );
  const closeOverlay = useCallback((id: string) => {
    const close = closers.current[id] ?? takePaletteCloser(id);
    delete closers.current[id];
    close?.();
  }, []);
  const openChooser = useCallback(
    (side: ChooserSide) => {
      setChooserSide(side);
      openOverlay(OVERLAY.chooser);
    },
    [openOverlay]
  );
  const openSlippage = useCallback(() => openOverlay(OVERLAY.slippage), [openOverlay]);
  const openInfo = useCallback(
    (topic: InfoTopic) => {
      setInfoTopic(topic);
      openOverlay(OVERLAY.explain);
    },
    [openOverlay]
  );

  const handleFlip = useCallback(() => {
    setFromToken(toToken);
    setToToken(fromToken);
    setFromAmount('');
  }, [fromToken, toToken]);

  const handlePick = useCallback(
    (token: SwapToken) => {
      const other = chooserSide === 'pay' ? toToken : fromToken;
      if (sameToken(token, other)) {
        handleFlip();
      } else if (chooserSide === 'pay') {
        setFromToken(token);
        setFromAmount('');
      } else {
        setToToken(token);
      }
      closeOverlay(OVERLAY.chooser);
    },
    [chooserSide, closeOverlay, fromToken, handleFlip, toToken]
  );

  const runPreflight = useCallback(() => {
    try {
      if (!quotes.bestQuote) throw new Error('No route found.');
      validateTokenAmount(fromAmount, fromToken.decimals);
      validateSpendableBalance(BigInt(quotes.bestQuote.amountIn), balances.fromBalanceRaw);
      validateSlippageBps(slippageBps);
      validateSwapQuote(quotes.bestQuote);
      setPreflightError('');
      return true;
    } catch (e) {
      setPreflightError(e instanceof Error ? e.message : 'Swap preflight failed');
      return false;
    }
  }, [quotes.bestQuote, fromAmount, fromToken.decimals, balances.fromBalanceRaw, slippageBps]);

  const handleReview = useCallback(() => {
    execution.clearError();
    if (!runPreflight()) return;
    openApproval();
    setPendingReview(true);
  }, [execution, openApproval, runPreflight]);

  // The approval froze: show it in the review sheet.
  useEffect(() => {
    if (approval) setFrozen(approval);
  }, [approval]);
  useEffect(() => {
    if (!pendingReview) return;
    setPendingReview(false);
    if (!approval) return;
    setFrozen(approval);
    setLeaving(false);
    shell.openSheet({ name: 'swap-review' });
  }, [pendingReview, approval, shell]);

  // A refreshed quote freezes again once it arrives.
  useEffect(() => {
    if (!refreezing) return;
    if (approval) {
      setRefreezing(false);
      return;
    }
    if (quotes.quoting) return;
    if (quotes.bestQuote && quotes.quoteExpiresAt > Date.now()) {
      if (runPreflight()) openApproval();
      else setRefreezing(false);
    } else if (quotes.quoteError) {
      setRefreezing(false);
    }
  }, [refreezing, approval, quotes.quoting, quotes.bestQuote, quotes.quoteExpiresAt, quotes.quoteError, runPreflight, openApproval]);

  // Leaving the review (any way: X, Cancel, Done, drag, back) unfreezes; a confirmed swap is acknowledged.
  const wasOpen = useRef(false);
  useEffect(() => {
    const closed = wasOpen.current && !reviewOpen;
    wasOpen.current = reviewOpen;
    if (!closed) return;
    closeApproval();
    setFrozen(null);
    setRefreezing(false);
    setLeaving(false);
    if (!execution.executing && execution.progress !== 'confirmed' && !execution.intent) execution.clearError();
    setSessionSwap(false);
  }, [reviewOpen, closeApproval, execution]);
  useEffect(() => {
    if (reviewOpen || execution.executing || signing || execution.progress !== 'confirmed') return;
    execution.reset();
    setFromAmount('');
    quotes.clear();
  }, [reviewOpen, execution, signing, quotes]);

  const confirm = useCallback(async () => {
    if (!approval || approval.expiresAt <= Date.now() || signing) return;
    setSigning(true);
    setSessionSwap(true);
    try {
      await signReviewedSwap(execution, approval, balances.fromBalanceRaw);
    } finally {
      setSigning(false);
    }
  }, [approval, balances.fromBalanceRaw, execution, signing]);

  // A swap being signed or carried out holds the flow (no reload on a size change, no drag-away of its sheet).
  useEffect(() => {
    if (!signing && !execution.executing) return;
    return shell.hold('swap');
  }, [signing, execution.executing, shell]);

  const refreshQuote = useCallback(() => {
    closeApproval();
    quotes.refresh();
    setRefreezing(true);
  }, [closeApproval, quotes]);

  const cancel = useCallback(() => {
    setLeaving(true);
    shell.closeSheet();
  }, [shell]);

  const retry = useCallback(() => {
    if (execution.progress === 'reverted' || execution.progress === 'failed') execution.reset();
    execution.clearError();
    refreshQuote();
  }, [execution, refreshQuote]);

  const session: SwapSession = {
    approval,
    frozen,
    quotes,
    execution,
    signing,
    refreezing,
    sessionSwap,
    leaving,
    online,
    rateInverted,
    paxPrice: paxPrice?.latest,
    paxBalanceRaw: paxBalances.fromBalanceRaw,
    payToken: fromToken,
    actions: {
      confirm,
      cancel,
      refreshQuote,
      finish: cancel,
      retry,
      openInfo,
      toggleRate: () => setRateInverted((value) => !value),
      markLeaving: () => setLeaving(true),
    },
  };
  useLayoutEffect(() => {
    publishSwapSession(session);
  });
  useEffect(() => () => publishSwapSession(null), []);

  // ── Header chip, tab bar and pinned button ─────────────────────────────
  const pct = (slippageBps / 100).toFixed(2);
  useShellHeader(
    {
      variant: 'root-account',
      title: t.title,
      largeTitle: true,
      trailing: desktop ? undefined : (
        <Chip
          leading={<SlidersHorizontal aria-hidden="true" className="size-4" />}
          aria-label={fill(t.slippageChip, { percent: pct })}
          onClick={openSlippage}
        >
          {pct}%
        </Chip>
      ),
    },
    [pct, openSlippage, t, desktop]
  );
  useEffect(() => {
    shell.setTabBarHidden('swap-amount', amountFocused || chipsFocused);
  }, [amountFocused, chipsFocused, shell]);
  useEffect(() => () => shell.setTabBarHidden('swap-amount', false), [shell]);

  const overBalance = (() => {
    if (balances.fromBalanceRaw === null || balances.fromBalanceRaw === undefined) return false;
    const inputWei = parseAmountToWei(fromAmount, fromToken.decimals);
    if (!inputWei) return false;
    return BigInt(inputWei) > balances.fromBalanceRaw;
  })();
  const intentOpen = !!execution.intent && execution.progress !== 'confirmed';
  const button = swapButtonState({
    networkReady: true,
    online,
    hasAccount: !!recipient,
    intentOpen,
    amount: fromAmount,
    unsupported: supportedTokenDecimals(toToken.decimals) === null,
    quoting: quotes.quoting,
    hasQuote: !!quotes.bestQuote,
    quoteError: quotes.quoteError,
    overBalance,
    balanceLoading: !!recipient && balances.fromBalanceRaw === null && balances.loading,
    feesShort: false,
    priceImpact: quotes.bestQuote?.priceImpact ?? null,
    paySymbol: fromToken.symbol,
  });
  const reviewDisabled = button.disabled || execution.executing || pendingReview;

  const fillShare = (percent: number | 'max') => {
    const raw = balances.fromBalanceRaw;
    if (raw === null || raw === undefined) return;
    const amount = percent === 'max' ? raw : (raw * BigInt(percent)) / BigInt(100);
    setFromAmount(formatTokenAmount(amount, fromToken.decimals, fromToken.decimals));
  };
  const chipRow = (
    <div
      ref={chips}
      role="group"
      aria-label={t.amountShortcuts}
      className="flex gap-2 px-4"
      onPointerDown={(event) => event.preventDefault()}
      onFocus={() => setChipsFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setChipsFocused(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Tab' && event.shiftKey && event.target === chips.current?.querySelector('button')) {
          event.preventDefault();
          document.getElementById('pax-swap-amount')?.focus();
        }
      }}
    >
      <Chip onClick={() => fillShare(25)}>25%</Chip>
      <Chip onClick={() => fillShare(50)}>50%</Chip>
      <Chip onClick={() => fillShare('max')}>{t.max}</Chip>
      <Chip onClick={() => setFromAmount('')}>{t.clear}</Chip>
    </div>
  );

  // ── Recovery notice: an open journal intent blocks a new swap ─────────
  const recovery =
    intentOpen && execution.intent && !reviewOpen ? (
      <div className="flex flex-col gap-3">
        <Notice
          tone="warning"
          title={t.inProgress}
          action={{ label: t.checkStatus, onClick: () => void execution.recover() }}
        >
          {execution.progress === 'partial'
            ? fill(t.stepsConfirmed, {
                done: String(execution.completedLegs),
                total: String(execution.intent.expectedLegs),
              })
            : execution.progress === 'pending'
              ? t.waitingConfirmation
              : t.stepFailed}
        </Notice>
        <SwapLegList intent={execution.intent} />
        {(execution.progress === 'reverted' || execution.progress === 'failed') && (
          <Button variant="text" disabled={execution.executing} onClick={execution.reset}>
            {t.startNew}
          </Button>
        )}
      </div>
    ) : undefined;

  const errorLine = preflightError || (execution.execError && !execution.intent && !reviewOpen ? execution.execError : '');

  const form = (
        <SwapForm
          desktop={desktop}
          quotes={quotes}
          fromToken={fromToken}
          toToken={toToken}
          fromAmount={fromAmount}
          slippageBps={slippageBps}
          onFromTokenChange={setFromToken}
          onToTokenChange={setToToken}
          onFromAmountChange={(value) => {
            setFromAmount(value);
            setPreflightError('');
          }}
          onFlip={handleFlip}
          onChooseToken={openChooser}
          onSlippage={openSlippage}
          onInfo={openInfo}
          rateInverted={rateInverted}
          onToggleRate={() => setRateInverted((value) => !value)}
          onAmountFocusChange={setAmountFocused}
          onAmountTab={() => {
            const first = chips.current?.querySelector('button');
            if (!first) return false;
            setChipsFocused(true);
            first.focus();
            return true;
          }}
          recovery={recovery}
          errorLine={errorLine}
          online={online}
        />
  );
  const mainButton = (
    <Button
      id="swap-review-button"
      size="block"
      variant={button.destructive ? 'danger' : 'primary'}
      loading={button.loading}
      disabled={reviewDisabled}
      onClick={handleReview}
    >
      {button.label}
    </Button>
  );
  const slippageOpen = overlay === OVERLAY.slippage;

  return (
    <>
      {desktop ? (
        <TwoColumn
          sideWidth={480}
          gap={48}
          sideFirstBelowSplit
          sideFirstInDom
          main={<SwapChartPanel token={toToken} quote={quotes.bestQuote} rateInverted={rateInverted} />}
          side={
            <section aria-label={t.title} data-ui="swap-card" className={cn('flex flex-col gap-2 rounded-card bg-pax-container p-2', HAIRLINE)}>
              {/* The page heading (h1) carries the title; the card keeps only its settings gear. */}
              <div className="flex h-control-sm items-center justify-end">
                <button
                  ref={gear}
                  type="button"
                  aria-label={`${t.settings} · ${fill(t.slippageChip, { percent: pct })}`}
                  aria-haspopup="dialog"
                  aria-expanded={slippageOpen}
                  onClick={openSlippage}
                  className={cn(
                    'flex size-hit items-center justify-center rounded-full text-pax-subtle lg:size-control-sm hover:bg-pax-control active:bg-pax-pressed',
                    FOCUS
                  )}
                >
                  <Settings aria-hidden="true" className="size-icon-md" />
                </button>
              </div>
              {form}
              {mainButton}
            </section>
          }
        />
      ) : (
        <>
          <div className="flex w-full flex-col px-4 pb-6 pt-3">{form}</div>
          <ShellPinnedActions accessory={amountFocused || chipsFocused ? chipRow : undefined}>{mainButton}</ShellPinnedActions>
        </>
      )}

      <TokenChooserSheet
        open={overlay === OVERLAY.chooser}
        side={chooserSide}
        tokens={chooserSide === 'pay' ? heldTokens : (outputCatalogue.data ?? [])}
        loading={chooserSide === 'receive' && outputCatalogue.isPending}
        error={chooserSide === 'receive' ? outputCatalogue.error : null}
        selected={chooserSide === 'pay' ? fromToken : toToken}
        account={recipient}
        online={online}
        onPick={handlePick}
        onRetry={() => void outputCatalogue.refetch()}
        onClose={() => closeOverlay(OVERLAY.chooser)}
      />
      <SwapSlippageSheet
        anchor={desktop ? gear : undefined}
        open={slippageOpen}
        slippageBps={slippageBps}
        onConfirm={setSlippageBps}
        onClose={() => closeOverlay(OVERLAY.slippage)}
      />
      <SwapInfoSheet open={overlay === OVERLAY.explain} topic={infoTopic} onClose={() => closeOverlay(OVERLAY.explain)} />
    </>
  );
}
