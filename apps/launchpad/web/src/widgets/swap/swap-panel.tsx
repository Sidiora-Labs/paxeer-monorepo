'use client';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { SpendHint, useSpendField, useSpendReview } from '@/ui/providers/spend-limits';
import { useTradeExecutionDeployment } from '../trading/transaction-controls/deployment-context';
import { receiptTiming } from '@/core/chain-timing';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from 'wagmi';
import { useOptimisticReceipt } from '@/hooks/tx/use-optimistic-receipt';
import {
  useReadErc20Allowance,
  useReadErc20Balance,
  useReadErc20Decimals,
  useReadQuoterQuoteMultihop,
  ROUTER_ADDRESS,
  LAUNCHPAD_ADDRESS,
} from '@/core/network/contracts';
import { formatUnits, maxUint256, zeroAddress, erc20Abi, parseAbi, encodeFunctionData, type Address, type Hash, type TransactionReceipt } from 'viem';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { homeChainOfPool, ensureHomeChain, homeChainClient, homeChainMessage, type HomeChain } from '../trade/home-chain';
import { formatNumber, formatCurrency, formatUsdl, safeFixed } from '@/utils/format';
import type { Operations } from '@kindle/sdk';
import { useOperations } from '@/core/market/operations';
import type { PoolStats } from '@/core/market/use-stats-batch';
import { PoolNotFoundError, resolvePoolIdentity } from '@/core/market/pool-resolver';
import { Coins, SearchX, X, ArrowDownUp, ChevronDown, Search } from 'lucide-react';
import { Avatar, Button, EmptyState, ErrorState, IconButton, Skeleton } from '@/ui/primitives';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';
import { SheetHandle } from '@/ui/primitives/sheet';
import { SlippageSelector, computeMinOut, DEFAULT_SLIPPAGE_BPS } from '@/widgets/trade/slippage-selector';
import { useDebouncedValue } from '@/hooks/ui/use-debounced-value';
import { parseAmount } from '../trading/transaction-controls/domain';
import { matchApproval, type PendingApproval } from './pending-swap';
import { permissionText, useExactPermits } from '../trading/permit-preference';
import { cachedPermit, forgetPermit, permitValue, permitRouterAbi, readPermit, signPermit } from '../trading/transaction-controls/permit';
import { actionFailed, orderNotSent, BatchFailed, checkAtomic, finishRecovery, parseBatch, approvalCall, sendAtomic, sendOrder, batchMode } from '../trading/transaction-controls/order-wallet';
import { transactionFingerprint } from '../trading/transaction-controls/providers';
import { amountErrorText, PENDING_AMOUNT_CODES, tradeActionClass } from '../trading/trade-panel-parts';
import { cn } from '@/lib/utils';
import type { SpendReview } from '@/core/wallet-sdk/embedded_sdk/embedded/spend';
import { pendingSwaps, orderKey, reserveOrder, rememberSwap, usePageOrder } from '../trading/transaction-controls/page-order';
import { plainTradeError, lostTrade, type TradeError } from '../trading/trade-copy';
import { openAuthModal } from '@/shell/auth-modal-store';
import { createSwapNames, searchSwapTokens, swapStats, swapTokenInfo, useSwapTokenList, useSwapTokenSearch, type SwapNames, type TokenInfo } from './swap-token-source';

const homeSwapAbi = parseAbi(['function swapTokenForToken(address tokenIn,address tokenOut,uint256 amountIn,uint256 minAmountOut,uint256 deadline) returns (uint256 amountOut,uint256 intermediateUsdl)']);

export function swapAllowanceRequest(token: Address, owner: Address) {
  return { token, owner, spender: LAUNCHPAD_ADDRESS } as const;
}

export type { TokenInfo } from './swap-token-source';
export { loadSwapTokens } from './swap-token-source';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A search text that is a whole pool or token address, lower-cased; null otherwise. */
export function pastedAddress(input: string): string | null {
  const value = input.trim();
  return ADDRESS.test(value) ? value.toLowerCase() : null;
}

/**
 * The coin behind a pasted pool or token address, through the pool resolver
 * (IF_POOL_DETAIL, then IF_SEARCH by token and by pool). Null when no served
 * pool or token answers to the address.
 */
export async function lookupSwapToken(operations: Operations, input: string, signal: AbortSignal, names: SwapNames = createSwapNames()): Promise<TokenInfo | null> {
  const candidate = pastedAddress(input);
  if (!candidate) return null;
  let resolved: Awaited<ReturnType<typeof resolvePoolIdentity>>;
  try {
    resolved = await resolvePoolIdentity(candidate, { operations }, signal);
  } catch (error) {
    if (error instanceof PoolNotFoundError && !signal.aborted) return null;
    throw error;
  }
  const { poolAddress, tokenAddress } = resolved.identity;
  const detail = resolved.detail?.data ?? null;
  const metaByToken = await names.read([tokenAddress], signal);
  return swapTokenInfo(poolAddress, tokenAddress, metaByToken[tokenAddress] ?? null, detail ? swapStats(detail.stats as PoolStats) : null, detail?.token);
}

// ── Token Selector Modal ────────────────────────────────────────

function TokenSelectorModal({
  open,
  tokens,
  balances,
  onSelect,
  onClose,
  excludeAddress,
  loading,
  error,
  onRetry,
  lookup,
  hasMore,
  loadingMore,
  onLoadMore,
  searchCoins,
}: {
  open: boolean;
  tokens: TokenInfo[];
  loading: boolean;
  /** A page of the list is on its way after the first one. */
  loadingMore: boolean;
  /** The list has pages the picker has not read yet. */
  hasMore: boolean;
  /** Reads the next page of the list (one page per call). */
  onLoadMore: () => void;
  /** The last page read failed; `onRetry` reads that page again. */
  error: string | null;
  onRetry: () => void;
  /** Asks the server for coins matching a name or ticker. */
  searchCoins: (query: string, signal: AbortSignal) => Promise<TokenInfo[]>;
  balances: Record<string, { raw: bigint; decimals: number }>;
  onSelect: (t: TokenInfo) => void;
  onClose: () => void;
  excludeAddress?: string;
  /** Resolves a pasted pool or token address the list does not carry. */
  lookup: (address: string, signal: AbortSignal) => Promise<TokenInfo | null>;
}) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ address: string; state: 'loading' | 'ready' | 'error'; token: TokenInfo | null; attempt: number } | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  useEffect(() => {
    if (open) setSearch('');
  }, [open]);

  const q = search.trim().toLowerCase();
  const pasted = pastedAddress(search);
  const listed = pasted !== null && tokens.some(t => t.tokenAddress.toLowerCase() === pasted || t.poolAddress.toLowerCase() === pasted);
  const lookupAddress = open && pasted !== null && !listed ? pasted : null;
  useEffect(() => {
    if (!lookupAddress) return;
    const controller = new AbortController();
    setFound({ address: lookupAddress, state: 'loading', token: null, attempt: lookupAttempt });
    lookup(lookupAddress, controller.signal)
      .then(token => { if (!controller.signal.aborted) setFound({ address: lookupAddress, state: 'ready', token, attempt: lookupAttempt }); })
      .catch(() => { if (!controller.signal.aborted) setFound({ address: lookupAddress, state: 'error', token: null, attempt: lookupAttempt }); });
    return () => controller.abort();
  }, [lookupAddress, lookup, lookupAttempt]);
  const served = useSwapTokenSearch(searchCoins, open ? search : '');

  // More rows load when the list is scrolled to its end, and when the rows held do not fill it.
  const listRef = useRef<HTMLDivElement>(null);
  const atEnd = (list: HTMLElement) => list.scrollTop + list.clientHeight >= list.scrollHeight - 96;
  const browsing = open && !q && hasMore && !loading && !loadingMore && !error;
  useEffect(() => {
    const list = listRef.current;
    if (browsing && list && list.clientHeight > 0 && list.scrollHeight <= list.clientHeight) onLoadMore();
  }, [browsing, tokens.length, onLoadMore]);

  if (!open) return null;

  const excluded = (t: TokenInfo) => !!excludeAddress && t.tokenAddress.toLowerCase() === excludeAddress.toLowerCase();
  const filtered = tokens.filter((t) => {
    if (excluded(t)) return false;
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.symbol.toLowerCase().includes(q) ||
      t.tokenAddress.toLowerCase().includes(q) ||
      t.poolAddress.toLowerCase().includes(q)
    );
  });
  // Rows already loaded answer first; the server's matches follow once they arrive.
  for (const match of served.tokens) {
    if (!excluded(match) && !filtered.some(t => t.tokenAddress === match.tokenAddress)) filtered.push(match);
  }
  const current = lookupAddress && found?.address === lookupAddress && found.attempt === lookupAttempt ? found : null;
  const extra = current?.token ?? null;
  if (extra && !excluded(extra) && !filtered.some(t => t.tokenAddress === extra.tokenAddress)) filtered.push(extra);
  const lookingUp = !!lookupAddress && (!current || current.state === 'loading');
  const searching = served.status === 'loading';

  return (
    <ModalDialog open={open} onClose={onClose} aria-labelledby="swap-selector-title" className="sl-floating sl-sheet max-h-[var(--sl-dialog-max-height)] max-w-modal-width-sm flex-col rounded-md">
      <SheetHandle phoneOnly />
      <div className="shrink-0 p-4 pb-3">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="swap-selector-title" className="text-base font-semibold text-text">Select a coin</h2>
          <IconButton label="Close coin selector" icon={<X />} size="sm" onClick={onClose} />
        </div>
        {/* The shared field shell: keyboard focus draws the one ring on the shell, a click draws none. */}
        <div className="sl-field flex min-h-control-height-md min-w-0 items-center gap-2 rounded-sm border bg-surface-2 px-3">
          <Search aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
          <label htmlFor="swap-coin-search" className="sr-only">Search coins</label><input
            id="swap-coin-search"
            data-autofocus
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, symbol, or address"
            className="-my-px h-full min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-faint"
          />
        </div>
      </div>

      <div
        ref={listRef}
        data-coin-list
        onScroll={(event) => { if (browsing && atEnd(event.currentTarget)) onLoadMore(); }}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2 pb-2"
      >
        {filtered.length === 0 && (
          loading || lookingUp || searching ? (
            <div role="status" className="px-4 py-2 text-text-faint text-xs"><span className="sr-only">{lookingUp ? 'Looking up this address…' : searching ? 'Searching coins…' : 'Loading coins…'}</span><Skeleton variant="rows" rows={3} /></div>
          ) : current?.state === 'error' ? (
            <ErrorState title="This address can't be looked up right now" message="Something went wrong, try again" onRetry={() => setLookupAttempt(value => value + 1)} />
          ) : served.status === 'error' ? (
            <ErrorState title="Search can't reach the server right now" message="Something went wrong, try again" onRetry={served.retry} />
          ) : error && tokens.length === 0 && !pasted ? (
            <ErrorState title="Coins can't load right now" message="Something went wrong, try again" onRetry={onRetry} />
          ) : search.trim() ? (
            <EmptyState icon={SearchX} title={`No coins match "${search.trim()}"`} body="Try a different name, symbol or address." announce />
          ) : (
            <EmptyState icon={Coins} title="No coins to swap yet" body="Coins appear here as soon as they start trading." action={<Button variant="secondary" size="sm" href="/create">Create coin</Button>} announce />
          )
        )}
        {filtered.map((token) => {
          const bal = balances[token.tokenAddress.toLowerCase()];
          const balFmt = bal !== undefined ? Number(formatUnits(bal.raw, bal.decimals)) : null;
          const marketCap = token.marketCap !== null && token.marketCap > 0 ? formatCurrency(token.marketCap) : null;
          return (
            <button
              key={token.tokenAddress}
              type="button"
              data-coin-row
              onClick={() => { onSelect(token); onClose(); }}
              className="flex min-h-list-row w-full shrink-0 items-center gap-3 rounded-sm border border-transparent px-[calc(var(--sl-space-2)-var(--sl-edge-width))] py-1 text-left transition-colors duration-fast hover:bg-surface-hover"
            >
              <span data-coin-row-avatar className="inline-flex size-9 shrink-0"><Avatar src={token.logo} name={token.name} size="lg" shape="square" decorative className="size-9" /></span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span data-coin-row-name className="min-w-0 truncate text-base font-semibold text-text" title={token.name}>{token.name}</span>
                <span className="flex min-w-0 items-center gap-1 text-sm text-text-muted">
                  <span data-coin-row-ticker className="min-w-0 truncate text-sm text-text-muted" title={token.symbol}>{token.symbol}</span>
                  {balFmt !== null && balFmt > 0 ? <span className="shrink-0 tabular-nums">· {formatNumber(balFmt, 2)}</span> : null}
                </span>
              </div>
              {marketCap !== null ? (
                <span className="flex shrink-0 flex-col items-end">
                  <span data-coin-row-figure className="text-base font-semibold tabular-nums text-text">{marketCap}</span>
                  <span className="text-sm text-text-muted">MC</span>
                </span>
              ) : null}
            </button>
          );
        })}
        {filtered.length > 0 && searching ? (
          <div role="status" className="px-4 py-2 text-2xs text-text-faint">Searching all coins…</div>
        ) : null}
        {filtered.length > 0 && served.status === 'error' ? (
          <div className="px-4 py-2"><ErrorState variant="chip" wrap message="Search can't reach the server right now" onRetry={served.retry} /></div>
        ) : null}
        {!q && loadingMore ? (
          <div role="status" className="px-4 py-2 text-text-faint text-xs"><span className="sr-only">Loading more coins…</span><Skeleton variant="rows" rows={2} /></div>
        ) : null}
        {!q && error && tokens.length > 0 ? (
          <div className="px-4 py-2"><ErrorState variant="chip" wrap message="More coins can't load right now" onRetry={onRetry} /></div>
        ) : null}
      </div>
    </ModalDialog>
  );
}

// ── Token Input Box ─────────────────────────────────────────────

export function TokenInputBox({
  label,
  token,
  amount,
  onAmountChange,
  balance,
  decimals,
  readOnly,
  invalid,
  placeholder = '0.00',
  onSelectClick,
  onMaxClick,
}: {
  label: string;
  token: TokenInfo | null;
  amount: string;
  onAmountChange?: (v: string) => void;
  balance: bigint | null;
  decimals: number | undefined;
  readOnly?: boolean;
  invalid?: boolean;
  /** What the empty field shows; a field that has no price to show says so instead of 0.00. */
  placeholder?: string;
  onSelectClick: () => void;
  onMaxClick?: () => void;
}) {
  const balFmt = balance !== null && decimals !== undefined ? Number(formatUnits(balance, decimals)) : null;
  const usdValue = token && token.price !== null && amount && parseFloat(amount) > 0
    ? parseFloat(amount) * token.price
    : 0;

  return (
    <div className={`sl-field rounded-sm border bg-surface-2 px-[calc(var(--sl-space-3)-var(--sl-edge-width))] py-[calc(var(--sl-space-3)-var(--sl-edge-width))] transition-colors duration-base ${invalid ? 'border-danger' : 'border-surface-3'}`}>
      <span className="mb-1 block text-sm text-text-muted">{label}</span>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${label} amount`}
            aria-invalid={invalid || undefined}
            value={amount}
            onChange={onAmountChange ? (e) => onAmountChange(e.target.value) : undefined}
            readOnly={readOnly}
            placeholder={placeholder}
            className={`w-full min-w-0 rounded-xs bg-transparent text-md font-semibold tabular-nums text-text caret-text placeholder:text-text-faint ${readOnly ? 'cursor-default' : ''}`}
            min="0"
            step="any"
          />
        </div>
        <button
          type="button"
          onClick={onSelectClick}
          data-coin-chip
          className="inline-flex h-8 min-h-8 min-w-0 max-w-1/2 shrink-0 items-center gap-1.5 rounded-xs border border-transparent bg-surface-3 pl-1 pr-2 transition-colors duration-fast hover:bg-surface-hover"
        >
          <span data-coin-chip-avatar className="inline-flex shrink-0">
            {token ? <Avatar src={token.logo} name={token.symbol} size="sm" shape="square" decorative /> : <Coins aria-hidden="true" className="size-icon-md text-text-muted" />}
          </span>
          {token ? (
            <span className="min-w-0 truncate text-sm font-semibold text-text" title={token.symbol}>{token.symbol}</span>
          ) : <span title="Select coin" className="min-w-0 truncate text-sm font-semibold text-text">Select coin</span>}
          <ChevronDown aria-hidden="true" className="size-icon-sm shrink-0 text-text-muted" />
        </button>
      </div>
      {balFmt !== null || usdValue > 0 ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums text-text-muted">
          {balFmt !== null ? <span className="inline-flex items-center gap-1.5">
            Balance: {formatNumber(balFmt, 4)}
            {onMaxClick && !readOnly ? <button type="button" onClick={onMaxClick} className="whitespace-nowrap rounded-xs font-semibold text-text hover:text-text-muted">{amount && parseFloat(amount) > 0 && balFmt > 0 && parseFloat(amount) >= balFmt ? 'Using Max' : 'Use Max'}</button> : null}
          </span> : null}
          {usdValue > 0 ? <span>{formatCurrency(usdValue)}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Main Swap Panel ─────────────────────────────────────────────

/** One quote detail under the main action: a muted label and its value. */
export function SwapDetailLine({ label, value, valueClassName }: { label: string; value: ReactNode; valueClassName?: string }) {
  return (
    <div data-swap-detail className="flex justify-between gap-2 text-sm">
      <span className="text-text-muted">{label}</span>
      <span className={cn('min-w-0 truncate text-right text-text', valueClassName)}>{value}</span>
    </div>
  );
}

export function readSwapQuote(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const fields = ['amountOut', 'intermediateUsdl', 'sellFeeAmount', 'buyFeeAmount', 'sellPriceImpactBps', 'buyPriceImpactBps', 'combinedPriceImpactBps', 'poolA', 'poolB'] as const;
  const values = Array.isArray(raw) ? raw : fields.map(field => (raw as Record<string, unknown>)[field]);
  const [amountOut, intermediateUsdl, sellFeeAmount, buyFeeAmount, sellPriceImpactBps, buyPriceImpactBps, combinedPriceImpactBps, poolA, poolB] = values as unknown[];
  if (typeof amountOut !== 'bigint' || amountOut <= 0n || typeof intermediateUsdl !== 'bigint' || intermediateUsdl <= 0n || typeof sellFeeAmount !== 'bigint' || sellFeeAmount < 0n || typeof buyFeeAmount !== 'bigint' || buyFeeAmount < 0n || typeof sellPriceImpactBps !== 'bigint' || typeof buyPriceImpactBps !== 'bigint' || typeof combinedPriceImpactBps !== 'bigint' || typeof poolA !== 'string' || typeof poolB !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(poolA) || !/^0x[0-9a-fA-F]{40}$/.test(poolB) || poolA === zeroAddress || poolB === zeroAddress) return null;
  if ([sellPriceImpactBps, buyPriceImpactBps, combinedPriceImpactBps].some(value => value < 0n || value > 10000n)) return null;
  return { amountOut, intermediateUsdl, sellFeeAmount, buyFeeAmount, sellPriceImpactBps: Number(sellPriceImpactBps), buyPriceImpactBps: Number(buyPriceImpactBps), combinedPriceImpactBps: Number(combinedPriceImpactBps), poolA, poolB };
}

// Keep this page's accepted work across panel remounts even when storage fails.
export { pendingSwaps };

function finishSwapRecovery(key: string, expected?: string | null) {
  if (expected && pendingSwaps.get(key)?.swap === expected) rememberSwap(key);
  try {
    return finishRecovery(localStorage, key, expected);
  } catch {
    return 'pending';
  }
}

export function useSwapQuoteExecution({ tokenIn, tokenOut, poolIn, poolOut, amountIn, enabled, slippageBps, needsApproval = false, refetchAllowance }: {
  tokenIn: `0x${string}`;
  tokenOut: `0x${string}`;
  poolIn?: `0x${string}`;
  poolOut?: `0x${string}`;
  amountIn: bigint;
  enabled: boolean;
  needsApproval?: boolean;
  refetchAllowance?: () => unknown;
  slippageBps: number;
}) {
  const { address, chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const root = usePublicClient({ chainId: 125 });
  const { data: wallet } = useWalletClient();
  const [homeError, setHomeError] = useState<TradeError | null>(null);
  const [homePending, setHomePending] = useState(false);
  const [home, setHome] = useState<HomeChain | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeAttempt, setHomeAttempt] = useState(0);
  const [homeTxHash, setHomeTxHash] = useState<Hash>();
  const [homeReceipt, setHomeReceipt] = useState<TransactionReceipt>();
  const [homeApprovalReceipt, setHomeApprovalReceipt] = useState<TransactionReceipt>();
  type HomeAttempt = { home: HomeChain; hash: Hash; sender: Address; target: Address; data: `0x${string}`; action: 'approve' | 'swap' };
  const [homeRecovery, setHomeRecovery] = useState<HomeAttempt | null>(null);
  const homeChecking = useRef(false);

  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setClock(Date.now()), 500);
    return () => clearInterval(timer);
  }, [enabled]);
  const reviewing = useSpendReview();
  const debouncedAmountIn = useDebouncedValue(amountIn, 250);
  const { data: quoteRaw, error: readQuoteError, refetch: refreshQuote, isSuccess: quoteSuccess, isFetching: quoteFetching, dataUpdatedAt: quoteUpdatedAt } = useReadQuoterQuoteMultihop(
    { tokenIn, tokenOut, amountIn: debouncedAmountIn },
    enabled && !reviewing && debouncedAmountIn > 0n,
  );
  // A quote is a read: it needs no account, so signed out the same read stands as an estimate.
  // Only a connected wallet may act on it.
  const estimate = useMemo(() => {
    if (!enabled ||
        amountIn !== debouncedAmountIn || !quoteSuccess || quoteFetching || !quoteRaw || Math.max(clock, Date.now()) - quoteUpdatedAt >= 30000) return null;
    const result = readSwapQuote(quoteRaw);
    if (!result || (poolIn && result.poolA.toLowerCase() !== poolIn.toLowerCase()) || (poolOut && result.poolB.toLowerCase() !== poolOut.toLowerCase())) return null;
    return { identity: { chainId, tokenIn, tokenOut, amountIn: debouncedAmountIn }, ...result };
  }, [quoteRaw, quoteSuccess, quoteFetching, quoteUpdatedAt, enabled, chainId, tokenIn, tokenOut, poolIn, poolOut, amountIn, debouncedAmountIn, clock >= quoteUpdatedAt + 30000]);
  const quote = isConnected ? estimate : null;

  const minAmountOut = estimate ? computeMinOut(estimate.amountOut, slippageBps) : 0n;
  const approval = useMemo(() => quote && minAmountOut > 0n ? { quote, minAmountOut, address, slippageBps } : null,
    [quote, minAmountOut, slippageBps, address]);
  const [txHash, setTxHash] = useState<Hash>();
  const [approvalHash, setApprovalHash] = useState<Hash>();
  const recoveryKey = isConnected && address ? orderKey(address, chainId!) : undefined;
  const page = usePageOrder(recoveryKey, setHomeError);
  const direct = typeof page?.swap === 'object' ? page.swap : undefined;
  const [recheck, setRecheck] = useState(0);
  const recoveryHome = chainId === 125 ? null : home;
  const [recovered, setRecovered] = useState<'approval' | 'approved' | 'batch' | 'unknown' | 'failed'>();
  const unresolved = recovered === 'approval' || recovered === 'batch' || recovered === 'unknown';
  // Trades on either leg's pool wake the existing receipt check.
  const swapRecovery = useOptimisticReceipt(homeTxHash ? undefined : direct?.hash ?? txHash, { poolAddresses: [poolIn, poolOut] });
  const directPending = swapRecovery.isPending && !!direct;
  useEffect(() => {
    if (!recoveryKey || !txHash || homeTxHash || swapRecovery.isPending) return;
    const pending = pendingSwaps.get(recoveryKey)?.swap;
    if (typeof pending !== 'object' || pending.hash !== txHash) return;
    rememberSwap(recoveryKey);
    setRecovered(finishSwapRecovery(recoveryKey, pending.approval) ? 'unknown' : undefined);
  }, [recoveryKey, txHash, homeTxHash, swapRecovery.isPending]);
  useEffect(() => {
    const pending = recoveryKey && pendingSwaps.get(recoveryKey)?.swap;
    setRecovered(undefined);
    setHomeError(null);
    setApprovalHash(undefined);
    setTxHash(typeof pending === 'object' ? pending.hash : undefined);
    setHomeApprovalReceipt(undefined);
    if (recoveryKey && !pendingSwaps.get(recoveryKey)?.waiting && pending && (typeof pending === 'string' || pending.cleanupPending)) setRecovered('unknown');
    if (typeof pending === 'object') return;
    if (!recoveryKey || !address || !chainId || !root || !wallet || pendingSwaps.get(recoveryKey)?.waiting) return;
    const controller = new AbortController();
    const { signal } = controller;
    const resume = async () => {
      let text: string | null = null;
      try {
        text = pending || localStorage.getItem(recoveryKey);
        if (!text) return;
        const saved = JSON.parse(text);
        if (saved.action === 'swap') {
          setRecovered('batch');
          const batch = parseBatch(text, ROUTER_ADDRESS);
          if (!batch || chainId !== 125) throw new Error('Invalid wallet batch');
          const hash = await checkAtomic(wallet, address, batch.id, signal, batch.sequential);
          if (signal.aborted) return;
          setTxHash(hash);
          setRecovered(finishSwapRecovery(recoveryKey, text) ? 'unknown' : undefined);
        } else {
          setRecovered('approval');
          if (chainId !== 125 && recoveryHome?.chainId !== chainId) {
            setRecovered('unknown');
            return;
          }
          const receipt = await matchApproval(recoveryHome ? homeChainClient(recoveryHome) : root, saved, address, LAUNCHPAD_ADDRESS, chainId);
          if (signal.aborted) return;
          setHomeApprovalReceipt(receipt);
          setRecovered(finishSwapRecovery(recoveryKey, text) ? 'unknown' : receipt.status === 'success' ? 'approved' : 'failed');
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof BatchFailed) {
          const spend = spendRefusal(error);
          const action = !!spend || error.message === orderNotSent || error.message === actionFailed;
          setRecovered(finishSwapRecovery(recoveryKey, text) ? 'unknown' : action ? undefined : 'failed');
          if (spend || action) setHomeError(spend ? { spend } : error.message);
        } else setRecovered('unknown');
      }
    };
    void resume();
    return () => controller.abort();
  }, [address, chainId, recoveryKey, root, wallet, recheck, recoveryHome]);
  useEffect(() => {
    if (direct) setTxHash(direct.hash);
    if (!page?.waiting && typeof page?.swap === 'string') setRecovered('unknown');
  }, [page, direct]);
  const snapshot = { approval, isConnected, isPending: !!page?.waiting || !!page?.lost || !!page?.attempt || !!page?.batch || unresolved || directPending || homePending || !!homeRecovery, address, tokenIn, tokenOut, amountIn, slippageBps, chainId };
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const batchScope = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    batchScope.current = controller;
    return () => controller.abort();
  }, [recoveryKey]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!enabled || homePending || page?.waiting) return;
    const refresh = () => { if (!document.hidden) void refreshQuote(); };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, homePending, refreshQuote, page?.waiting]);

  const resolveHome = async (): Promise<HomeChain | null> => {
    if (!poolIn || !poolOut) return null;
    if (!root) throw new Error('The market chain could not be read. Try again.');
    const rpc = getPaxeerRpcUrl();
    const [left, right] = await Promise.all([
      homeChainOfPool(root, poolIn, rpc),
      homeChainOfPool(root, poolOut, rpc),
    ]);
    if (left.chainId !== right.chainId) throw new Error('These coins trade on different home chains.');
    return left;
  };

  useEffect(() => {
    let active = true;
    setHome(null);
    setHomeError(null);
    if (!poolIn || !poolOut) { setHomeLoading(false); return; }
    setHomeLoading(true);
    void resolveHome().then(value => { if (active) setHome(value); })
      .catch(error => { if (active) setHomeError(homeChainMessage(error)); })
      .finally(() => { if (active) setHomeLoading(false); });
    return () => { active = false; };
  }, [poolIn, poolOut, root, homeAttempt]);

  const switchToHome = async () => {
    if (page?.waiting || !home) return;
    setHomeError(null);
    setHomePending(true);
    try {
      if (home.registryNumber === 0) await switchChainAsync({ chainId: 125 });
      else {
        if (!wallet) throw new Error('Connect your wallet to trade.');
        await ensureHomeChain(wallet, home);
      }
    } catch (error) { setHomeError(homeChainMessage(error)); }
    finally { setHomePending(false); }
  };

  const checkHomeReceipt = async (attempt: HomeAttempt) => {
    if (homeChecking.current) return;
    homeChecking.current = true;
    setHomeError(null);
    try {
      const client = homeChainClient(attempt.home);
      const receipt = await client.waitForTransactionReceipt({ ...receiptTiming, hash: attempt.hash });
      const [transaction, block, chainId] = await Promise.all([
        client.getTransaction({ hash: receipt.transactionHash }),
        client.getBlock({ blockNumber: receipt.blockNumber }),
        client.getChainId(),
      ]);
      if (chainId !== attempt.home.chainId || block.hash !== receipt.blockHash || transaction.from.toLowerCase() !== attempt.sender.toLowerCase()) throw new Error('Transaction confirmation does not match this wallet or chain.');
      if (transactionFingerprint(transaction.to ?? transaction.from, transaction.input, transaction.value) !== transactionFingerprint(attempt.target, attempt.data)) {
        setHomeRecovery(null);
        throw new Error('Transaction cancelled or changed in your wallet. Review the trade again.');
      }
      if (attempt.action === 'approve') setHomeApprovalReceipt(receipt);
      else setHomeReceipt(receipt);
      setHomeRecovery(null);
      if (receipt.status !== 'success') throw new Error(attempt.action === 'approve' ? 'Approval was not confirmed.' : 'Swap was not confirmed.');
    } catch (error) { setHomeError(homeChainMessage(error)); }
    finally { homeChecking.current = false; }
  };

  const exactPermits = useExactPermits();
  const value = permitValue(amountIn, exactPermits);
  const [permitRevision, refreshPermit] = useState(0);
  const [signingPermit, setSigningPermit] = useState(false);
  const [capability, setCapability] = useState<{wallet: typeof wallet; address: typeof address; token: Address; permit?: Awaited<ReturnType<typeof readPermit>>; mode: Awaited<ReturnType<typeof batchMode>>}>();
  useEffect(() => {
    if (!wallet || !address || !needsApproval || chainId !== 125) return;
    let live = true;
    setCapability(undefined);
    void batchMode(wallet, address).then(async mode => {
      const permit = !mode && root ? await readPermit(root, tokenIn, address) : undefined;
      if (live) setCapability({ wallet, address, mode, token: tokenIn, permit });
    });
    return () => { live = false; };
  }, [wallet, address, needsApproval, chainId, tokenIn, root, permitRevision]);
  const checking = needsApproval && chainId === 125 && (!capability || capability.wallet !== wallet || capability.address !== address || capability.token !== tokenIn);
  const mode = !checking && chainId === 125 && capability?.mode;
  const permit = needsApproval && !checking && chainId === 125 ? capability?.permit : undefined;
  const atomic = mode === 'atomic';
  const sequential = mode === 'sequential';
  const requestSwap = async (review?: SpendReview) => {
    const approved = approval;
    const current = latest.current;
    if (!recoveryKey || pendingSwaps.has(recoveryKey) || !approved || !wallet || !address || !current.isConnected || current.isPending ||
        current.approval !== approved || checking || Date.now() - quoteUpdatedAt >= 30000) return;
    if ((poolIn && poolOut && !home) || chainId !== (home?.chainId ?? 125)) return;
    setRecovered(undefined);
    const stillHere = () => mounted.current && latest.current.address === address && latest.current.chainId === chainId;
    setTxHash(undefined);
    setApprovalHash(undefined);
    setHomeReceipt(undefined);
    setHomeTxHash(undefined);
    setHomeApprovalReceipt(undefined);
    setHomeError(null);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const trade = { to: ROUTER_ADDRESS, data: encodeFunctionData({ abi: homeSwapAbi, functionName: 'swapTokenForToken',
      args: [tokenIn, tokenOut, amountIn, approved.minAmountOut, deadline] }) };
    const release = reserveOrder(recoveryKey);
    if (!release) return;
    let submitted: string | undefined;
    const remember = (text: string) => {
      // The wallet has already returned a hash or batch ID, even if this write fails.
      submitted = text;
      rememberSwap(recoveryKey, text);
      localStorage.setItem(recoveryKey, text);
    };
    const finish = (hash?: Hash) => {
      const cleanupPending = !!finishSwapRecovery(recoveryKey, submitted);
      // A direct payment has no batch ID. Keep watching it even when storage was empty.
      if (hash) rememberSwap(recoveryKey, { hash, approval: cleanupPending ? submitted : undefined, cleanupPending });
      if (cleanupPending && stillHere()) setRecovered('unknown');
    };
    try {
      const approve = approvalCall(tokenIn, LAUNCHPAD_ADDRESS, atomic ? amountIn : undefined);
      if (needsApproval && mode) {
        const hash = await sendAtomic(wallet, address, [approve, trade], id => {
          remember(JSON.stringify({ action: 'swap', id, call: trade, sequential }));
        }, sequential, 'trade', review, batchScope.current?.signal);
        if (stillHere()) setTxHash(hash);
        finish();
        return;
      }
      if (permit && root) {
        const allowance = await root.readContract({ address: tokenIn, abi: erc20Abi,
          functionName: 'allowance', args: [address, LAUNCHPAD_ADDRESS] });
        const checkIntent = () => {
          const next = latest.current;
          if (!mounted.current || next.approval !== approved || !next.isConnected || next.address !== address ||
              next.chainId !== chainId || Date.now() - quoteUpdatedAt >= 30000)
            throw new Error('Order changed. Refresh the price.');
        };
        checkIntent();
        if (allowance < amountIn) {
          setSigningPermit(!cachedPermit(permit, value));
          const signed = await signPermit(wallet, permit, LAUNCHPAD_ADDRESS, value, review);
          setSigningPermit(false);
          trade.data = encodeFunctionData({
            abi: permitRouterAbi, functionName: 'swapTokenForTokenWithPermit',
            args: [tokenIn, tokenOut, amountIn, approved.minAmountOut, deadline, signed],
          });
        }
        await root.call({ account: address, ...trade });
        checkIntent();
      } else if (needsApproval) {
        const client = home?.registryNumber ? homeChainClient(home) : root;
        if (!client) throw new Error('Market chain unavailable.');
        const hash = await sendOrder(wallet, address, approve, chainId, undefined, review);
        if (stillHere()) setApprovalHash(hash);
        const pending: PendingApproval = { owner: address, spender: LAUNCHPAD_ADDRESS, token: tokenIn, hash, chainId };
        remember(JSON.stringify(pending));
        const receipt = await client.waitForTransactionReceipt({ ...receiptTiming, hash });
        const [transaction, allowance] = await Promise.all([
          client.getTransaction({ hash: receipt.transactionHash }),
          client.readContract({ address: tokenIn, abi: erc20Abi, functionName: 'allowance',
            args: [address, LAUNCHPAD_ADDRESS], blockNumber: receipt.blockNumber }),
        ]);
        if (receipt.status !== 'success' || transaction.from.toLowerCase() !== address.toLowerCase() ||
            transaction.to?.toLowerCase() !== tokenIn.toLowerCase() || transaction.input !== approve.data || allowance !== maxUint256)
          throw new Error('Approval did not match this order.');
        if (stillHere()) setHomeApprovalReceipt(receipt);
        const next = latest.current;
        if (!mounted.current || !next.isConnected || next.address !== address || next.tokenIn !== tokenIn || next.tokenOut !== tokenOut ||
            next.amountIn !== amountIn || next.slippageBps !== slippageBps || next.chainId !== chainId ||
            Date.now() - quoteUpdatedAt >= 30000 || deadline < BigInt(Math.floor(Date.now()/1000) + 125)) throw new Error('Order changed. Refresh the price.');
      }
      const hash = await sendOrder(wallet, address, trade, chainId, 'trade', review);
      if (permit) forgetPermit(permit, value);
      if (!home?.registryNumber) {
        if (stillHere()) setTxHash(hash);
        finish(hash);
        return;
      }
      setHomeTxHash(hash);
      const attempt: HomeAttempt = { home, hash, sender: address, target: ROUTER_ADDRESS, data: trade.data, action: 'swap' };
      setHomeRecovery(attempt);
      finish();
      await checkHomeReceipt(attempt);
    } catch (error) {
      const spend = spendRefusal(error);
      if (spend || error instanceof BatchFailed) {
        finish();
        if (stillHere() && sequential) void refetchAllowance?.();
      } else if (stillHere()) {
        try {
          if (submitted || localStorage.getItem(recoveryKey)) setRecovered('unknown');
        } catch { setRecovered('unknown'); }
      }
      if (stillHere()) setHomeError(spend ? { spend } : homeChainMessage(error));
      release(error);
    }
    finally {
      release();
      if (permit) {
        setSigningPermit(false);
        refreshPermit(value => value + 1);
      }

    }
  };

  return {
    quote, estimate, minAmountOut, home, homeLoading, switchToHome, retryHome: () => setHomeAttempt(value => value + 1),
    quoteLoading: enabled && !estimate && (quoteFetching || amountIn !== debouncedAmountIn),
    quoteError: enabled && estimate && minAmountOut === 0n ? 'This amount is too small to protect against price changes. Increase it and try again.' : enabled && !estimate && !quoteFetching && amountIn === debouncedAmountIn ? (readQuoteError ? plainTradeError(readQuoteError.message) : quoteSuccess ? 'The price expired or could not be read. Refresh and try again.' : null) : null,
    refreshQuote: () => { setHomeError(null); void refreshQuote(); },
    recovered, retryPending: () => setRecheck(value => value + 1),
    requestSwap: () => requestSwap(), submitSwap: requestSwap, permit, exactPermits, permitReady: !!permit && !!cachedPermit(permit, value), signingPermit, atomic, sequential, checking, approvalHash, homeTxHash, homeReceipt, homeApprovalReceipt, homeError: page?.lost ? lostTrade : homeError,
    swapRecovery, homeRecovery, retryHomeReceipt: () => { if (homeRecovery) void checkHomeReceipt(homeRecovery); },
    isPending: snapshot.isPending, txHash: homeTxHash ?? txHash,
  };
}

function SwapReceiptRecovery({ recovery }: { recovery: ReturnType<typeof useOptimisticReceipt> }) {
  const [replacementHash, setReplacementHash] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (recovery.state === 'cancelled' || recovery.state === 'changed_action') return <p role="alert">{recovery.state === 'cancelled' ? 'Transaction cancelled in your wallet. You can try again.' : 'Transaction replaced with a different action. Review the trade again.'}</p>;
  if (recovery.state !== 'delayed' && recovery.state !== 'quarantined' && !recovery.error) return null;
  return <div>
    <ErrorState variant="chip" wrap message="This transaction is taking longer than usual. Check its status before trading again." onRetry={recovery.retry} />
    <label>Replacement transaction ID<input value={replacementHash} onChange={event => setReplacementHash(event.target.value)} /></label>
    <Button size="sm" variant="secondary" onClick={() => { setError(null); void recovery.inspectReplacement(replacementHash as Hash).catch(caught => setError(plainTradeError(homeChainMessage(caught)))); }}>Check replacement</Button>
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

function skipAllowance() {}

export default function SwapPanel() {
  const { address, isConnected, chainId } = useAccount();
  const [actionError, setActionError] = useState<string | null>(null);

  const [tokenIn, setTokenIn] = useState<TokenInfo | null>(null);
  const [tokenOut, setTokenOut] = useState<TokenInfo | null>(null);
  const [amountIn, setAmountIn] = useState('');
  const [selectorFor, setSelectorFor] = useState<'in' | 'out' | null>(null);
  const [slippageBps, setSlippageBps] = useState(DEFAULT_SLIPPAGE_BPS);

  const operations = useOperations();
  // Swappable coins, one page of the v2 pool list (newest first) at a time, with
  // their statistics and names; the picker asks the server search for the rest.
  // One names reader per panel: a names batch the metadata service does not serve is not asked again.
  const [names] = useState(createSwapNames);
  const coinList = useSwapTokenList(operations, names);
  const { tokens, loading: tokensLoading } = coinList;
  const lookupToken = useCallback((address: string, signal: AbortSignal) => lookupSwapToken(operations, address, signal, names), [operations, names]);
  const searchTokens = useCallback((query: string, signal: AbortSignal) => searchSwapTokens(operations, query, signal, names), [operations, names]);

  // ── Balances ──────────────────────────────────────────────────
  const tokenInAddr = (tokenIn?.tokenAddress || zeroAddress) as `0x${string}`;
  const tokenOutAddr = (tokenOut?.tokenAddress || zeroAddress) as `0x${string}`;
  const userAddr = (address || zeroAddress) as `0x${string}`;

  // Amounts use the decimals the selected token reports on chain.
  const { data: tokenInDecRaw, error: tokenInDecError, refetch: refetchInDecimals } = useReadErc20Decimals({ token: tokenInAddr });
  const { data: tokenOutDecRaw, error: tokenOutDecError, refetch: refetchOutDecimals } = useReadErc20Decimals({ token: tokenOutAddr });
  const tokenInDec = tokenInDecRaw !== undefined && tokenInDecRaw !== null
    ? Number(tokenInDecRaw) : undefined;
  const tokenOutDec = tokenOutDecRaw !== undefined && tokenOutDecRaw !== null
    ? Number(tokenOutDecRaw) : undefined;

  const { data: balInRaw, error: balInError, refetch: refetchBalIn } = useReadErc20Balance({ token: tokenInAddr, account: userAddr });
  const { data: balOutRaw, error: balOutError, refetch: refetchBalOut } = useReadErc20Balance({ token: tokenOutAddr, account: userAddr });

  const balIn = balInRaw !== undefined && balInRaw !== null ? BigInt(String(balInRaw)) : null;
  const balOut = balOutRaw !== undefined && balOutRaw !== null ? BigInt(String(balOutRaw)) : null;

  // Build balances map for the selector (lazy — just what we know). Without an account
  // the reads ask about the zero address, which is nobody's balance.
  const balances = useMemo(() => {
    const map: Record<string, { raw: bigint; decimals: number }> = {};
    if (!isConnected) return map;
    if (tokenIn && balIn !== null && tokenInDec !== undefined) map[tokenIn.tokenAddress.toLowerCase()] = { raw: balIn, decimals: tokenInDec };
    if (tokenOut && balOut !== null && tokenOutDec !== undefined) map[tokenOut.tokenAddress.toLowerCase()] = { raw: balOut, decimals: tokenOutDec };
    return map;
  }, [isConnected, tokenIn, tokenOut, balIn, balOut, tokenInDec, tokenOutDec]);

  // ── Allowance ─────────────────────────────────────────────────
  const deployment = useTradeExecutionDeployment();
  const callerPayment = chainId === 125 && deployment?.callerPayment === true &&
    deployment.router.toLowerCase() === ROUTER_ADDRESS.toLowerCase();
  const allowanceQuery = useReadErc20Allowance(swapAllowanceRequest(tokenInAddr, userAddr), !callerPayment);
  const allowanceRaw = allowanceQuery.data;
  const allowanceError = !callerPayment && allowanceQuery.error;
  const refetchAllowance = callerPayment ? skipAllowance : allowanceQuery.refetch;
  const allowance = allowanceRaw !== undefined && allowanceRaw !== null ? BigInt(String(allowanceRaw)) : null;

  // ── Quote ─────────────────────────────────────────────────────
  // Only a connected account has a balance to check the amount against; signed out,
  // the amount is checked for its form alone and no balance is claimed.
  const amount = parseAmount(amountIn, tokenInDec, isConnected ? balIn ?? undefined : undefined);
  const parsedAmountIn = amount.parsedRaw ?? 0n;
  const hasAmount = !amount.errorCode && parsedAmountIn > 0n;
  // An amount typed before a coin is chosen has no decimals to check against yet.
  const amountCode = !tokenIn && amountIn.trim() !== '' ? 'coin_not_chosen' : amount.errorCode;
  const amountPending = !!amountCode && PENDING_AMOUNT_CODES.has(amountCode);
  // A quote is a read: signed out it still prices the amount, and the action stays "Connect wallet".
  const canQuote = !!tokenIn && !!tokenOut && hasAmount && tokenOutDec !== undefined && tokenIn.tokenAddress !== tokenOut.tokenAddress;
  const allowancePending = !callerPayment && allowance === null;
  const needsApproval = !callerPayment && hasAmount && allowance !== null && allowance < parsedAmountIn;
  const { recovered, retryPending, quote, estimate, minAmountOut, quoteLoading, quoteError, refreshQuote, submitSwap, permit, exactPermits, permitReady, signingPermit, atomic, sequential, checking, approvalHash,
    home, homeLoading, switchToHome, retryHome, swapRecovery, homeReceipt, homeApprovalReceipt, homeError, homeRecovery, retryHomeReceipt, isPending: swapPending } = useSwapQuoteExecution({
    tokenIn: tokenInAddr, tokenOut: tokenOutAddr, amountIn: parsedAmountIn,
    poolIn: tokenIn?.poolAddress as Address | undefined, poolOut: tokenOut?.poolAddress as Address | undefined,
    enabled: canQuote, slippageBps, needsApproval, refetchAllowance,
  });

  // What the panel shows: the read's estimate, signed in or out. Only `quote` (signed in) can be acted on.
  const estOut = estimate && tokenOutDec !== undefined ? Number(formatUnits(estimate.amountOut, tokenOutDec)) : null;
  const intermediateUsdl = estimate ? parseFloat(formatUnits(estimate.intermediateUsdl, 6)) : null; // USDL is always 6
  const totalFee = estimate
    ? parseFloat(formatUnits(estimate.sellFeeAmount + estimate.buyFeeAmount, 6)) // fees in USDL
    : null;
  const combinedImpact = estimate ? estimate.combinedPriceImpactBps / 100 : null;

  // ── Approval state ────────────────────────────────────────────
  const approvalRecovery = useOptimisticReceipt(home?.registryNumber ? undefined : approvalHash);
  const { receipt: rootApproveReceipt } = approvalRecovery;
  const approveReceipt = homeApprovalReceipt ?? rootApproveReceipt;
  const approveConfirming = approvalRecovery.isPending && !homeApprovalReceipt;

  useEffect(() => {
    if (approveReceipt?.status === 'success') refetchAllowance();
  }, [approveReceipt, refetchAllowance]);

  // ── Swap execution ────────────────────────────────────────────
  const { receipt: rootSwapReceipt } = swapRecovery;
  const swapReceipt = homeReceipt ?? rootSwapReceipt;

  const completedSwap = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (swapReceipt?.status === 'success' && completedSwap.current !== swapReceipt.transactionHash) {
      completedSwap.current = swapReceipt.transactionHash;
      setAmountIn('');
      refetchBalIn();
      refetchBalOut();
      refetchAllowance();
    }
  }, [swapReceipt, refetchBalIn, refetchBalOut, refetchAllowance]);

  const insufficientBalance = amount.errorCode === 'insufficient_balance';
  const isPending = swapPending || swapRecovery.isPending || approveConfirming;

  const quoteUnavailable = canQuote && (!quote || minAmountOut === 0n);

  const price = tokenIn && ['USDL', 'USDC', 'USDT'].includes(tokenIn.symbol) ? 1 : tokenIn?.price ?? 0;
  const withField = useSpendField(setAmountIn, price, tokenInDec);
  const actionInFlight = useRef<string | undefined>(undefined);
  const handleSwap = async (email = false) => {
    if (!isConnected) { openAuthModal('trade'); return; }
    const key = address && chainId ? orderKey(address, chainId) : undefined;
    if (!key || actionInFlight.current === key) return;
    actionInFlight.current = key;
    setActionError(null);
    try {
      if (!home || homeLoading) return;
      if (chainId !== home.chainId) { await switchToHome(); return; }
      if (!canQuote || isPending || insufficientBalance || allowancePending || balIn === null || allowanceError || balInError || tokenInDecError || tokenOutDecError) return;
      await withField(submitSwap, email ? amountIn : undefined);
    } catch (error) { setActionError(plainTradeError(homeChainMessage(error))); }
    finally { if (actionInFlight.current === key) actionInFlight.current = undefined; }
  };

  // ── Side switcher ─────────────────────────────────────────────
  const handleFlip = useCallback(() => {
    setTokenIn(tokenOut);
    setTokenOut(tokenIn);
    setAmountIn('');
  }, [tokenIn, tokenOut]);

  const handleMaxIn = () => {
    if (balIn !== null && tokenInDec !== undefined) setAmountIn(formatUnits(balIn, tokenInDec));
  };

  // ── Button label ──────────────────────────────────────────────
  const buttonLabel = (() => {
    if (!isConnected) return 'Connect wallet';
    if (homeLoading) return 'Reading market chain...';
    if (home && chainId !== home.chainId) return swapPending ? 'Switching...' : 'Switch to market chain';
    if (swapPending && !signingPermit && !approveConfirming) return 'Confirming...';
    if (!tokenIn) return 'Select a coin to pay with';
    if (!tokenOut) return 'Select a coin to receive';
    if (tokenIn.tokenAddress === tokenOut.tokenAddress) return 'Pick two different coins';
    if (insufficientBalance) return `Not enough ${tokenIn.symbol}`;
    if (amount.errorCode) return amountErrorText(amount.errorCode, tokenInDec ?? 0);
    if (!hasAmount) return 'Enter an amount';
    if (signingPermit) return 'Sign permit in wallet';
    if (approveConfirming) return `Approving...`;
    if (swapRecovery.isPending) return 'Confirming...';
    if (allowancePending || balIn === null) return callerPayment ? 'Loading balance...' : 'Loading balance and allowance...';
    if (checking) return 'Checking wallet...';
    if (quoteLoading) return 'Getting price...';
    return 'Swap';
  })();

  const buttonDisabled = isConnected && (!home || homeLoading || (chainId !== home.chainId ? swapPending :
    !canQuote || !hasAmount || isPending || insufficientBalance || allowancePending || balIn === null || !!allowanceError || !!balInError || !!tokenInDecError || !!tokenOutDecError || (quoteUnavailable || checking)));

  const readError = (tokenIn && (tokenInDecError || balInError || allowanceError)) || (tokenOut && (tokenOutDecError || balOutError));
  const retryReads = () => {
    void refetchInDecimals(); void refetchOutDecimals();
    void refetchBalIn(); void refetchBalOut(); void refetchAllowance();
  };

  const effectiveRate =
    estOut !== null && parseFloat(amountIn) > 0
      ? estOut / parseFloat(amountIn)
      : null;

  return (
    <div className="relative mx-auto w-full max-w-[calc(var(--sl-space)*115)]">
      <div data-swap-card className="overflow-hidden rounded-md border border-surface-3 bg-surface-1">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
          <h1 className="shrink-0 text-lg font-semibold text-text">Swap</h1>
          <div className="flex min-w-0 items-center gap-2">
            <SlippageSelector bps={slippageBps} onChange={setSlippageBps} />
            <div className="hidden items-center gap-1.5 text-sm text-text-muted sm:flex">
              <img src="/icons/ArrowsLeftRight.svg" alt="" width={launchpadGeometry.smallBadge} height={launchpadGeometry.smallBadge} className="opacity-60" />
              Token to Token
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 px-4 pb-4">
          <div className="flex flex-col">
            {/* Token In */}
            <TokenInputBox
              label="You pay"
              token={tokenIn}
              amount={amountIn}
              onAmountChange={setAmountIn}
              balance={isConnected ? balIn : null}
              decimals={tokenInDec}
              onSelectClick={() => setSelectorFor('in')}
              invalid={!!amountCode && !amountPending}
              onMaxClick={handleMaxIn}
            />

            <SpendHint amount={amountIn} set={setAmountIn} price={price} decimals={tokenInDec}
              confirm={() => void handleSwap(true)} disabled={buttonDisabled} />
            {/* Switch: sits on the seam between the two fields */}
            <div data-swap-seam className="relative z-10 flex h-1 items-center justify-center">
              <IconButton label="Switch tokens" icon={<ArrowDownUp />} variant="raised" size="md" onClick={handleFlip} className="border-4 border-surface-1 bg-surface-3 hover:bg-surface-hover" />
            </div>

            {/* Token Out */}
            <TokenInputBox
              label="You receive"
              token={tokenOut}
              amount={estimate && tokenOutDec !== undefined ? formatUnits(estimate.amountOut, tokenOutDec) : ''}
              balance={isConnected ? balOut : null}
              decimals={tokenOutDec}
              readOnly
              placeholder={quoteError && !estimate ? '—' : undefined}
              onSelectClick={() => setSelectorFor('out')}
            />
          </div>

          {/* Insufficient balance warning */}
          {insufficientBalance && (
            <div className="py-1 text-center text-sm text-danger">
              Not enough {tokenIn?.symbol}
            </div>
          )}

          {amountCode && amountPending ? <p role="status" className="text-xs text-text-muted">{amountErrorText(amountCode, tokenInDec ?? 0)}</p>
            : amountCode && amountCode !== 'insufficient_balance' ? <p role="alert" className="text-xs text-danger">{amountErrorText(amountCode, tokenInDec ?? 0)}</p> : null}
          {readError ? <ErrorState variant="chip" wrap message="Coin balances or details can't load right now." onRetry={retryReads} /> : null}
          {quoteError ? <ErrorState variant="chip" wrap message={quoteError} onRetry={refreshQuote} /> : null}
          {recovered && <div role="status" className="text-sm text-text-muted">
            {recovered === 'approval' && 'Checking your pending approval...'}
            {recovered === 'approved' && 'Approval confirmed. Review the swap and submit when ready. No swap was sent.'}
            {recovered === 'batch' && 'Checking your pending wallet batch...'}
            {recovered === 'failed' && 'Your wallet request failed. Review the order before trying again.'}
            {recovered === 'unknown' && <>Check wallet activity before placing another order. <Button size="sm" variant="secondary" onClick={retryPending}>Check status</Button></>}
          </div>}
          {homeError && homeRecovery ? <ErrorState variant="chip" wrap message={plainTradeError(homeError)} onRetry={retryHomeReceipt} /> : homeError && !home ? <ErrorState variant="chip" wrap message={plainTradeError(homeError)} onRetry={retryHome} /> : homeError || actionError ? <p role="alert" className="text-xs text-danger">{homeError ? plainTradeError(homeError) : actionError}</p> : null}
          {[approvalRecovery, swapRecovery].map((recovery, index) => <SwapReceiptRecovery key={index} recovery={recovery} />)}
          {needsApproval && !permit && quote && !checking && !isPending ? <p className="text-xs text-text-muted">{sequential ? 'Confirm once to enable unlimited spending of the input token and swap.' : atomic ? 'Includes approval for this amount.' : `First swap grants unlimited ${tokenIn?.symbol} spending. The swap follows automatically after approval.`}</p> : null}
          {quote && (quote.combinedPriceImpactBps > 500 || slippageBps > 500) ? <p className="text-xs text-warning">High price risk. Check the minimum before swapping.</p> : null}
          {/* Swap / Approve button: the accent fill in every state, at reduced strength while it waits */}
          <button
            type="button"
            data-swap-action
            onClick={() => void handleSwap()}
            disabled={buttonDisabled}
            className={cn(tradeActionClass('buy', 'lg'), buttonDisabled ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent-hover active:bg-accent-active')}
          >
            {buttonLabel}
          </button>

          {permit && quote && <p className="text-xs text-text-muted">
            {permitReady ? 'Permit signed. Confirm the swap in your wallet.' : permissionText(tokenIn?.symbol ?? 'token', formatUnits(parsedAmountIn, tokenInDec ?? 0), exactPermits, 'swap')}
          </p>}
          {/* Quote details */}
          {canQuote && hasAmount && (
            <div data-swap-details className="flex flex-col gap-1.5 px-1 pt-1 tabular-nums">
              {quoteLoading && !estimate && (
                <div className="animate-pulse py-1 text-center text-sm text-text-muted">Getting price...</div>
              )}
              {estimate && (
                <>
                  {/* Rate */}
                  {effectiveRate !== null && (
                    <div data-swap-detail className="flex justify-between gap-2 text-sm">
                      <span className="text-text-muted">Rate</span>
                      <span className="min-w-0 truncate text-right font-semibold text-text" title={`1 ${tokenIn?.symbol} = ${formatNumber(effectiveRate, 4)} ${tokenOut?.symbol}`}>
                        1 {tokenIn?.symbol} = {formatNumber(effectiveRate, 4)} {tokenOut?.symbol}
                      </span>
                    </div>
                  )}

                  {/* Intermediate USDL */}
                  {intermediateUsdl !== null && intermediateUsdl > 0 && (
                    <SwapDetailLine label="Route via USDL" value={formatUsdl(estimate.intermediateUsdl, { fractionDigits: 4, compact: true, compactDigits: 4, trimCompact: false })} />
                  )}

                  {/* Price impact */}
                  <div data-swap-detail className="flex justify-between gap-2 text-sm">
                    <span className="text-text-muted">Price impact</span>
                    <span className={`font-semibold ${
                      combinedImpact !== null && combinedImpact > 5 ? 'text-danger' :
                      combinedImpact !== null && combinedImpact > 1 ? 'text-warning' : 'text-accent'
                    }`}>
                      {combinedImpact !== null ? `${safeFixed(combinedImpact, 2)}%` : '...'}
                    </span>
                  </div>

                  {/* Per-leg impacts */}
                  <div data-swap-detail className="flex justify-between gap-2 text-sm">
                    <span className="pl-2 text-text-muted">Sell side</span>
                    <span className="text-text-muted">{safeFixed(Number(estimate.sellPriceImpactBps) / 100, 2)}%</span>
                  </div>
                  <div data-swap-detail className="flex justify-between gap-2 text-sm">
                    <span className="pl-2 text-text-muted">Buy side</span>
                    <span className="text-text-muted">{safeFixed(Number(estimate.buyPriceImpactBps) / 100, 2)}%</span>
                  </div>

                  {/* Total fees */}
                  <SwapDetailLine label="Total fees" value={totalFee !== null ? formatUsdl(estimate.sellFeeAmount + estimate.buyFeeAmount, { fractionDigits: 4, compact: true, compactDigits: 4, trimCompact: false }) : '...'} />

                  {/* Min received (with slippage) */}
                  <div data-swap-detail className="flex justify-between gap-2 text-sm">
                    <span className="text-text-muted">Minimum received ({safeFixed(Number(slippageBps) / 100, 1)}% slippage)</span>
                    <span className="min-w-0 truncate text-right font-semibold text-text" title={tokenOut?.symbol}>
                      {tokenOutDec !== undefined ? `${formatNumber(Number(formatUnits(minAmountOut, tokenOutDec)), 4)} ${tokenOut?.symbol}` : '...'}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Swap success */}
          {(approveReceipt?.status === 'reverted' || swapReceipt?.status === 'reverted') && (
            <p role="alert" className="text-center text-sm text-danger">{approveReceipt?.status === 'reverted' ? "Approval didn't go through. Try again" : "Swap didn't go through. Try again"}</p>
          )}
          {swapReceipt?.status === 'success' && (
            <div className="py-1 text-center text-sm text-accent">
              Swapped!
            </div>
          )}
        </div>
      </div>

      {/* Loading state */}
      {tokensLoading && (
        <div role="status" className="absolute inset-x-0 top-full text-center text-text-faint text-2xs mt-4">
          Loading tokens...
        </div>
      )}

      {/* Token Selector Modal */}
      <TokenSelectorModal
        open={selectorFor !== null}
        tokens={tokens}
        hasMore={coinList.hasMore}
        loadingMore={coinList.loadingMore}
        onLoadMore={coinList.loadMore}
        searchCoins={searchTokens}
        balances={balances}
        onSelect={(t) => {
          if (selectorFor === 'in') setTokenIn(t);
          else setTokenOut(t);
          setSelectorFor(null);
        }}
        onClose={() => setSelectorFor(null)}
        excludeAddress={selectorFor === 'in' ? tokenOut?.tokenAddress : tokenIn?.tokenAddress}
        loading={tokensLoading}
        error={coinList.error}
        onRetry={coinList.retry}
        lookup={lookupToken}
      />
    </div>
  );
}
