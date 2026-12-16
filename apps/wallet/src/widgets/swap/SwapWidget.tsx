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
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { WalletStatus } from '@/wallet/WalletProvider';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { LockGate } from '@/widgets/lock';
import { useScopedQuery, useWalletQueryScope } from '@/lib/queries/scope';
import { buildSwap, type SwapBuild } from '@/lib/swap/build';
import { Settings, SlidersHorizontal } from 'lucide-react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { getActiveRpcUrl } from '@/lib/constants';
import { setSwapNetwork, getSwapNetwork, SWAP_READ_PATHS } from '@/lib/swap/network';
import { SwapQuoteSkeleton } from '@/components/ui/Skeletons';
import { Button, Chip, Notice } from '@/components/ui';
import { usePaxPriceQuery } from '@/lib/queries';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import {
  validateSlippageBps,
  MAX_CUSTOM_SWAP_SLIPPAGE_BPS,
  validateSpendableBalance,
  validateSwapQuote,
  validateTokenAmount,
} from '@/lib/txValidation';
import { SWAP_TOKENS, DEFAULT_SLIPPAGE_BPS, type SwapToken, type SwapQuote } from '@/lib/swap';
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
import { SwapSigningAdapter, type SwapRegister } from './swap-signing-adapter';
import { formatTokenAmount } from './swapFormat';
import { swapButtonState, SWAP_FORM_WORDS } from './swapButtonState';
import { loadSwapFormQuotes } from './useSwapQuotes';
import { fill } from './wording';
import { useLocale } from '@/providers/LocaleProvider';
import { publishSwapSession, type InfoTopic, type SwapSession } from './swapSession';
import { useHeldTokenCatalogue } from './useHeldTokens';
import { useOutputTokenCatalogue } from './useOutputTokens';
import { useSwapBalances } from './useSwapBalances';
import { useSwapQuoteSelection } from './useSwapQuoteSelection';
import { useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import { useSwapExecution } from './useSwapExecution';

export interface SwapWidgetProps {
  onPaxscan?: (path?: string) => void;
}

export function swapWalletEntry(status: WalletStatus, error: string | null, configured: boolean) {
  if (status === 'loading') return 'loading';
  if (status === 'locked') return 'locked';
  if (error) return 'unavailable';
  if (status === 'signed-out' || status === 'connecting') return 'signed-out';
  return configured ? 'ready' : 'unavailable';
}

export function SwapWidget(props: SwapWidgetProps) {
  const wallet = useWallet();
  const { t } = useLocale();
  const endpoint = getActiveRpcUrl();
  const chainId = wallet.chainId;
  const [attempt, setAttempt] = useState(0);
  const [acknowledgedError, setAcknowledgedError] = useState<string | null>(null);
  const network = useMemo(() => {
    if (wallet.status !== 'ready' || chainId === null) return null;
    return {
      chainId,
      endpoint,
      indexerUrl: SWAP_READ_PATHS.indexerUrl,
      metadataUrl: SWAP_READ_PATHS.metadataUrl,
    };
  }, [wallet.status, chainId, endpoint, attempt]);
  const [configured, setConfigured] = useState<typeof network>(null);
  useEffect(() => {
    if (!network) return;
    let provider: JsonRpcProvider | undefined;
    try {
      provider = new JsonRpcProvider(network.endpoint, network.chainId, { staticNetwork: true });
      setSwapNetwork({ ...network, provider });
      setConfigured(network);
    } catch {
      setConfigured(null);
    }
    return () => provider?.destroy();
  }, [network]);
  const entry = swapWalletEntry(
    wallet.status,
    wallet.error === acknowledgedError ? null : wallet.error,
    !!network && configured === network
  );
  if (entry === 'loading') return <SwapQuoteSkeleton />;
  if (entry === 'locked')
    return (
      <LockGate>
        <Onboarding />
      </LockGate>
    );
  if (entry === 'signed-out') return <Onboarding />;
  if (entry === 'unavailable')
    return (
      <div className="p-4">
        <Notice
          tone="warning"
          action={{
            label: t.common.retry,
            onClick: () => {
              const retry =
                wallet.status === 'ready' ? wallet.refresh() : wallet.refreshLocalState();
              void retry.then(
                () => {
                  setAcknowledgedError(wallet.error);
                  setAttempt((value) => value + 1);
                },
                () => setConfigured(null)
              );
            },
          }}
        >
          {SWAP_FORM_WORDS.unavailable}
        </Notice>
      </div>
    );
  return <ConnectedSwapWidget {...props} />;
}

export function useSwapHold(active: boolean) {
  const { hold } = useShell();
  useEffect(() => {
    if (active) return hold('swap');
  }, [active, hold]);
}

export async function invalidateConfirmedSwap(client: QueryClient, account: string, scope: string) {
  const address = account.toLowerCase();
  const accountReads = new Set([
    'portfolio',
    'balance',
    'holdings',
    'txHistory',
    'transfers',
    'txCount',
    'portfolioChart',
    'pnlHistory',
  ]);
  await client.invalidateQueries({
    predicate: ({ queryKey }) =>
      (queryKey[0] === 'wallet' &&
        queryKey[1] === scope &&
        typeof queryKey[2] === 'string' &&
        accountReads.has(queryKey[2]) &&
        queryKey[3] === address) ||
      (queryKey[0] === 'tokenDetailHistory' && queryKey[2] === address),
  });
}

export function useConfirmedSwapRefresh(confirmed: boolean, account: string | undefined) {
  const client = useQueryClient();
  const scope = useWalletQueryScope();
  const refreshed = useRef(false);
  useEffect(() => {
    if (!confirmed) {
      refreshed.current = false;
      return;
    }
    if (!account || refreshed.current) return;
    refreshed.current = true;
    void invalidateConfirmedSwap(client, account, scope);
  }, [confirmed, account, scope, client]);
}

export function swapSpendableBalance(balance: bigint, reserve: bigint, native: boolean): bigint {
  return native ? (balance > reserve ? balance - reserve : 0n) : balance;
}

export function swapFeesShort(
  balance: bigint | null,
  amount: bigint,
  reserve: bigint,
  native: boolean
): boolean {
  return balance !== null && balance - (native ? amount : 0n) < reserve;
}

export async function estimateSwapFeeReserve(
  quote: SwapQuote,
  slippageBps: number,
  recipient: string
): Promise<bigint> {
  const build = await buildSwap(
    quote,
    {
      tokenIn: quote.tokenIn,
      tokenOut: quote.tokenOut,
      amountIn: quote.amountIn,
      slippageBps,
      recipient,
    },
    recipient
  );
  const { provider } = getSwapNetwork();
  const fees = await provider.getFeeData();
  const price = fees.maxFeePerGas ?? fees.gasPrice;
  if (price === null) throw new Error('Network fee price unavailable');
  let gas = 0n;
  for (const { transaction } of build.transactions)
    gas += await provider.estimateGas({ ...transaction, from: recipient });
  return (gas * price * 120n + 99n) / 100n;
}

export function SwapAmountShortcuts({
  desktop,
  editing,
  nativeMaxDisabled,
  onFill,
  onClear,
  onFocusChange,
}: {
  desktop: boolean;
  editing: boolean;
  nativeMaxDisabled: boolean;
  onFill: (share: number | 'max') => void;
  onClear: () => void;
  onFocusChange: (focused: boolean) => void;
}) {
  const t = useLocale().t.swap;
  return (
    <div
      role="group"
      aria-label={t.amountShortcuts}
      className={cn('flex flex-wrap gap-2 pt-2 kbd:visible', !desktop && !editing && 'invisible')}
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange(false);
      }}
    >
      <Chip onClick={() => onFill(25)}>25%</Chip>
      <Chip onClick={() => onFill(50)}>50%</Chip>
      <Chip disabled={nativeMaxDisabled} onClick={() => onFill('max')}>
        {t.max}
      </Chip>
      <Chip onClick={onClear}>{t.clear}</Chip>
    </div>
  );
}

const OVERLAY = { chooser: 'token-chooser', slippage: 'slippage', explain: 'explain' } as const;

function ConnectedSwapWidget(props: SwapWidgetProps) {
  const { mode } = useWallet();
  return mode === 'local' ? <LocalSwapWidget {...props} /> : <SwapFlow {...props} />;
}

function LocalSwapWidget(props: SwapWidgetProps) {
  const register = useReviewedRequest();
  return <SwapFlow {...props} register={register} />;
}

function SwapFlow({ register }: SwapWidgetProps & { register?: SwapRegister }) {
  const shell = useShell();
  const { setTabBarHidden } = shell;
  const { t: catalogue } = useLocale();
  const t = catalogue.swap;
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
  const [chooserSide, setChooserSide] = useState<ChooserSide>('pay');
  const [infoTopic, setInfoTopic] = useState<InfoTopic>('impact');
  const [rateInverted, setRateInverted] = useState(false);
  const closers = useRef<Partial<Record<string, () => void>>>({});
  const overlay = shell.location.overlay;
  const desktop = useInterface() === 'desktop';
  const gear = useRef<HTMLButtonElement>(null);

  const balances = useSwapBalances(recipient, fromToken, toToken);
  const paxBalances = useSwapBalances(recipient, SWAP_TOKENS[0], toToken);
  const { data: paxPrice } = usePaxPriceQuery();
  const heldCatalogue = useHeldTokenCatalogue(recipient);
  const outputCatalogue = useOutputTokenCatalogue(
    overlay === OVERLAY.chooser && chooserSide === 'receive'
  );
  const selection = useSwapQuoteSelection({
    fromToken,
    toToken,
    fromAmount,
    slippageBps,
    recipient,
  });
  const { quotes, approval, openApproval, closeApproval } = selection;
  const execution = useSwapExecution();
  const signingAdapter = useMemo(() => new SwapSigningAdapter(), []);
  useEffect(() => () => signingAdapter.release(), [signingAdapter, frozen]);

  const reviewOpen = shell.location.sheets.some((sheet) =>
    sheet.some((frame) => frame.route.name === 'swap-review')
  );
  useSwapHold(signing || execution.executing);
  useConfirmedSwapRefresh(execution.progress === 'confirmed', recipient);
  const feeReserve = useScopedQuery<bigint>({
    queryKey: [
      'swapFeeReserve',
      recipient,
      fromToken,
      toToken,
      slippageBps,
      balances.fromBalanceRaw?.toString(),
    ],
    enabled:
      online &&
      !!recipient &&
      !reviewOpen &&
      !execution.executing &&
      !signing &&
      balances.fromBalanceRaw !== null &&
      balances.fromBalanceRaw > 0n &&
      supportedTokenDecimals(toToken.decimals) !== null,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const balance = balances.fromBalanceRaw;
      if (!recipient || balance === null || balance <= 0n) throw new Error('A balance is required');
      const probeAmount = balance > 1n ? balance / 2n : balance;
      const available = await loadSwapFormQuotes({
        tokenIn: fromToken,
        tokenOut: toToken,
        amountIn: probeAmount.toString(),
        slippageBps,
        recipient,
      });
      if (!available[0]) throw new Error('No fee estimate for this pair');
      return estimateSwapFeeReserve(available[0], slippageBps, recipient);
    },
  });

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
      validateSlippageBps(slippageBps, { maxBps: MAX_CUSTOM_SWAP_SLIPPAGE_BPS });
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
    if (quotes.quoteExpiresAt <= Date.now()) {
      quotes.refresh();
      setPendingReview(true);
      return;
    }
    if (!runPreflight()) return;
    openApproval();
    setPendingReview(true);
  }, [execution, openApproval, runPreflight, quotes]);

  // The approval froze: show it in the review sheet.
  useEffect(() => {
    if (approval) setFrozen(approval);
  }, [approval]);
  useEffect(() => {
    if (!pendingReview) return;
    if (!approval) {
      if (quotes.status === 'refreshing' || quotes.quoting) return;
      if (
        !quotes.quoteError &&
        quotes.bestQuote &&
        quotes.quoteExpiresAt > Date.now() &&
        runPreflight()
      ) {
        openApproval();
        return;
      }
      setPendingReview(false);
      return;
    }
    setPendingReview(false);
    setFrozen(approval);
    setLeaving(false);
    shell.openSheet({ name: 'swap-review' });
  }, [pendingReview, approval, shell, quotes, runPreflight, openApproval]);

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
  }, [
    refreezing,
    approval,
    quotes.quoting,
    quotes.bestQuote,
    quotes.quoteExpiresAt,
    quotes.quoteError,
    runPreflight,
    openApproval,
  ]);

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
    if (!execution.executing && execution.progress !== 'confirmed' && !execution.intent)
      execution.clearError();
    setSessionSwap(false);
  }, [reviewOpen, closeApproval, execution]);
  useEffect(() => {
    if (reviewOpen || execution.executing || signing || execution.progress !== 'confirmed') return;
    execution.reset();
    setFromAmount('');
    quotes.clear();
  }, [reviewOpen, execution, signing, quotes]);

  const confirm = useCallback(
    async (build: SwapBuild) => {
      if (!approval || approval.expiresAt <= Date.now() || signing) return;
      setSigning(true);
      setSessionSwap(true);
      try {
        await signingAdapter.sign(execution, build, balances.fromBalanceRaw, register);
      } finally {
        setSigning(false);
      }
    },
    [approval, balances.fromBalanceRaw, execution, signing, signingAdapter, register]
  );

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
    setTabBarHidden('swap-amount', amountFocused || chipsFocused);
  }, [amountFocused, chipsFocused, setTabBarHidden]);
  useEffect(() => () => setTabBarHidden('swap-amount', false), [setTabBarHidden]);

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
    feesShort:
      feeReserve.data !== undefined &&
      swapFeesShort(
        paxBalances.fromBalanceRaw,
        BigInt(parseAmountToWei(fromAmount, fromToken.decimals) ?? '0'),
        feeReserve.data,
        !!fromToken.isNative
      ),
    priceImpact: quotes.bestQuote?.priceImpact ?? null,
    paySymbol: fromToken.symbol,
  });
  const feesReady = feeReserve.data !== undefined && !feeReserve.isError;
  const reviewDisabled = button.disabled || execution.executing || pendingReview || !feesReady;
  const buttonLabel =
    !button.disabled && !feesReady
      ? feeReserve.isError
        ? SWAP_FORM_WORDS.feesUnavailableButton
        : SWAP_FORM_WORDS.checkingFees
      : button.label;

  const fillShare = (percent: number | 'max') => {
    const raw = balances.fromBalanceRaw;
    if (raw === null || raw === undefined) return;
    if (percent === 'max' && fromToken.isNative && !feesReady) return;
    const amount =
      percent === 'max'
        ? swapSpendableBalance(raw, feeReserve.data ?? 0n, !!fromToken.isNative)
        : (raw * BigInt(percent)) / BigInt(100);
    setFromAmount(formatTokenAmount(amount, fromToken.decimals, fromToken.decimals));
  };
  const chipRow = (
    <SwapAmountShortcuts
      desktop={desktop}
      editing={amountFocused || chipsFocused}
      nativeMaxDisabled={!!fromToken.isNative && !feesReady}
      onFill={fillShare}
      onClear={() => setFromAmount('')}
      onFocusChange={setChipsFocused}
    />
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

  const errorLine =
    preflightError ||
    (execution.execError && !execution.intent && !reviewOpen ? execution.execError : '');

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
      amountShortcuts={
        balances.fromBalanceRaw !== null && balances.fromBalanceRaw > 0n ? chipRow : undefined
      }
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
      {buttonLabel}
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
          main={<SwapChartPanel key={toToken.address || 'native'} token={toToken} />}
          side={
            <section
              aria-label={t.title}
              data-ui="swap-card"
              className={cn('flex flex-col gap-2 rounded-card bg-pax-container p-2', HAIRLINE)}
            >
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
              {feeReserve.isError && (
                <Notice
                  tone="warning"
                  action={
                    online
                      ? { label: catalogue.common.retry, onClick: () => void feeReserve.refetch() }
                      : undefined
                  }
                >
                  {SWAP_FORM_WORDS.feesUnavailable}
                </Notice>
              )}
              {mainButton}
            </section>
          }
        />
      ) : (
        <>
          <div className="flex w-full flex-col px-4 pb-6 pt-3">{form}</div>
          <ShellPinnedActions>
            {feeReserve.isError && (
              <Notice
                tone="warning"
                action={
                  online
                    ? { label: catalogue.common.retry, onClick: () => void feeReserve.refetch() }
                    : undefined
                }
              >
                {SWAP_FORM_WORDS.feesUnavailable}
              </Notice>
            )}
            {mainButton}
          </ShellPinnedActions>
        </>
      )}

      <TokenChooserSheet
        open={overlay === OVERLAY.chooser}
        side={chooserSide}
        tokens={chooserSide === 'pay' ? heldCatalogue.data : outputCatalogue.data}
        loading={
          chooserSide === 'pay'
            ? heldCatalogue.isPending && heldCatalogue.isFetching
            : outputCatalogue.isPending
        }
        error={chooserSide === 'pay' ? heldCatalogue.error : outputCatalogue.error}
        selected={chooserSide === 'pay' ? fromToken : toToken}
        account={recipient}
        online={online}
        onPick={handlePick}
        onRetry={() => {
          if (chooserSide === 'pay') void heldCatalogue.refetch();
          else void outputCatalogue.refetch();
        }}
        onClose={() => closeOverlay(OVERLAY.chooser)}
      />
      <SwapSlippageSheet
        anchor={desktop ? gear : undefined}
        open={slippageOpen}
        slippageBps={slippageBps}
        onConfirm={setSlippageBps}
        onClose={() => closeOverlay(OVERLAY.slippage)}
      />
      <SwapInfoSheet
        open={overlay === OVERLAY.explain}
        topic={infoTopic}
        onClose={() => closeOverlay(OVERLAY.explain)}
      />
    </>
  );
}
