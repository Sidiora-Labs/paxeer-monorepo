'use client';

/**
 * Activity (tab root): native transactions and token transfers in two sections, grouped by local day, 20 per page
 * on both cursors, with the open swap of this account's journal at the top of "Today".
 *
 * The first page flows through `useTxHistoryQuery` (cached, deduped, refetched on focus); later pages are read with
 * the same reader and its cursors.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import {
  ActivityRow,
  Button,
  Chip,
  EmptyState,
  ListGroup,
  Notice,
  RowCardSkeleton,
  SearchField,
  SegmentedControl,
  Skeleton,
  UnderlineTabs,
} from '@/components/ui';
import { useInterface } from '@/theme/interface';
import { useLocale } from '@/providers/LocaleProvider';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { fetchPortfolioTransactions } from '@/lib/api';
import { usePaxPriceQuery, useTxHistoryQuery, type TxHistoryRow } from '@/lib/queries';
import { normalizeHistory } from '@/lib/queries/transactions';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { LockScreen } from '@/widgets/lock/LockScreen';
import type { WalletStatus } from '@/wallet/WalletProvider';
import { ACTIVITY_WORDS } from './wording';
import { SwapActivityResult } from './SwapActivityResult';
import type { WalletHistoryCursor } from '@/lib/wallet-history';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { swapJournalStorage } from '@/platform/storage/swap-records';
import { SwapJournal, swapProgress, type SwapIntent } from '@/widgets/swap/swapJournal';
import { formatTokenAmount } from '@/widgets/swap/swapFormat';
import { dayLabel, groupByDay, timeLabel, updatedLabel } from './groupByDay';
import { RowIcon, StatusBadge, TransactionRow } from './TransactionRow';
import { Repeat } from 'lucide-react';

type ActivityTab = 'tx' | 'transfers';
type ActivityType = 'all' | 'sent' | 'received';

export interface TransactionsWidgetProps {
  onTxDetail?: (hash: string) => void;
  /** Shows a toast (the route passes the shell's). */
  onToast?: (title: string) => void;
}

const PAGE = 20;
/** Desktop: rows shown before "Show more", and the step of each press. */
const DESKTOP_ROWS = 25;
/**
 * The chosen section, kept in memory for the session (module state): a view never touches browser storage itself,
 * and the storage boundary has no accessor for it yet.
 */
let chosenTab: ActivityTab = 'tx';

function readTab(): ActivityTab {
  return chosenTab;
}

function writeTab(tab: ActivityTab) {
  chosenTab = tab;
}

/** Desktop toolbar filter: direction against the wallet, then a search over hash, addresses and symbol. */
export function filterRows(
  rows: readonly TxHistoryRow[],
  walletAddress: string,
  type: ActivityType,
  query: string
): TxHistoryRow[] {
  const wallet = walletAddress.toLowerCase();
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    const sent = row.fromAddress.toLowerCase() === wallet;
    if (type === 'sent' && !sent) return false;
    if (type === 'received' && sent) return false;
    if (!q) return true;
    return [
      row.hash,
      row.fromAddress,
      row.toAddress,
      row.symbol,
      row.details?.method,
      row.details?.approvalSymbol,
      row.details?.swapIn,
      row.details?.swapOut,
    ].some((field) => field?.toLowerCase().includes(q));
  });
}

/** The open (not yet confirmed) swap of this account's journal, polled every 8 s. */
function usePendingSwap(
  account: string | null,
  chainId: number | null,
  onConfirmed: () => void
): SwapIntent | null {
  const [pending, setPending] = useState<SwapIntent | null>(null);
  const previous = useRef<string | null>(null);
  const confirmed = useRef(onConfirmed);
  confirmed.current = onConfirmed;
  useEffect(() => {
    if (!account || chainId === null) {
      setPending(null);
      return;
    }
    const read = () => {
      let intent: SwapIntent | null = null;
      try {
        intent = new SwapJournal(swapJournalStorage, account, chainId).current();
      } catch {
        intent = null;
      }
      const progress = intent ? swapProgress(intent) : null;
      const open = intent && progress !== 'confirmed' ? intent : null;
      if (previous.current && (!open || open.id !== previous.current)) {
        if (intent && intent.id === previous.current && progress === 'confirmed')
          confirmed.current();
      }
      previous.current = open?.id ?? null;
      setPending(open);
    };
    read();
    const timer = window.setInterval(read, 8000);
    return () => window.clearInterval(timer);
  }, [account, chainId]);
  return pending;
}

export function ActivityAccess({
  status,
  mode,
  onAttempt,
}: {
  status: WalletStatus;
  mode: 'local' | 'embedded' | 'injected' | null;
  onAttempt(running: boolean): void;
}) {
  if (status === 'locked')
    return (
      <LockScreen custody={mode === 'embedded' ? 'embedded' : 'local'} onAttempt={onAttempt} />
    );
  if (status === 'loading' || status === 'connecting') return <RowCardSkeleton logo={40} />;
  return <Onboarding initialStep="embedded-signin" />;
}

export function TransactionsWidget(props: TransactionsWidgetProps) {
  const wallet = useWallet();
  const { activeAccount } = useWalletState();
  const [unlocking, setUnlocking] = useState(false);
  if (unlocking || wallet.status !== 'ready' || !activeAccount) {
    return (
      <ActivityAccess
        status={unlocking ? 'locked' : wallet.status}
        mode={wallet.mode}
        onAttempt={setUnlocking}
      />
    );
  }
  return (
    <ConnectedTransactionsWidget
      key={`${wallet.chainId}:${activeAccount.address.toLowerCase()}`}
      {...props}
    />
  );
}

export function ActivityPagination({
  canShowMore,
  paging,
  pageError,
  onMore,
  onRetry,
  wording: t,
  retry,
}: {
  canShowMore: boolean;
  paging: boolean;
  pageError: boolean;
  onMore(): void;
  onRetry(): void;
  wording: ReturnType<typeof useLocale>['t']['activity'];
  retry: string;
}) {
  if (pageError)
    return (
      <Notice tone="warning" action={{ label: retry, onClick: onRetry }}>
        {t.loadMoreFailed}
      </Notice>
    );
  if (paging)
    return (
      <div role="status" aria-label={t.loadingMore}>
        <RowCardSkeleton logo={40} />
        <RowCardSkeleton logo={40} />
      </div>
    );
  return canShowMore ? (
    <Button variant="secondary" size="inline" className="self-center" onClick={onMore}>
      {t.showMore}
    </Button>
  ) : null;
}

export function ActivityEmptySearch({
  more,
  title,
  children,
}: {
  more: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6 pt-8">
      <EmptyState icon="search" title={title} compact />
      {more && children}
    </div>
  );
}

export function JournalActivityRow({
  intent,
  onOpen,
  wording: t,
}: {
  intent: SwapIntent;
  onOpen(intent: SwapIntent): void;
  wording: ReturnType<typeof useLocale>['t']['activity'];
}) {
  const progress = swapProgress(intent);
  if (progress === 'confirmed') return null;
  const pending = progress === 'pending' || progress === 'partial';
  return (
    <ActivityRow
      icon={
        <RowIcon
          symbol={intent.quote.tokenIn.symbol}
          native
          glyph={<Repeat aria-hidden="true" />}
          badge={<StatusBadge kind={pending ? 'pending' : 'failed'} />}
        />
      }
      title={t.swap}
      sub={pending ? t.pending : t.failed}
      status={pending ? 'pending' : 'failed'}
      amount={`-${formatTokenAmount(intent.quote.amountIn, intent.quote.tokenIn.decimals)} ${intent.quote.tokenIn.symbol}`}
      onClick={() => onOpen(intent)}
    />
  );
}

function ConnectedTransactionsWidget({ onTxDetail, onToast }: TransactionsWidgetProps) {
  const { activeAccount } = useWalletState();
  const wallet = useWallet();
  const online = useOnlineStatus();
  const address = activeAccount?.address;
  const walletAddress = address ?? '';
  const { t: catalog, locale } = useLocale();
  const words = ACTIVITY_WORDS[locale];
  const [result, setResult] = useState<SwapIntent | null>(null);
  const t = catalog.activity;
  const [tab, setTab] = useState<ActivityTab>('tx');
  useEffect(() => setTab(readTab()), []);
  const desktop = useInterface() === 'desktop';
  const [type, setType] = useState<ActivityType>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(DESKTOP_ROWS);

  const txQuery = useTxHistoryQuery(address, PAGE);
  const { data: paxPrice } = usePaxPriceQuery();
  const [more, setMore] = useState<{ transactions: TxHistoryRow[]; transfers: TxHistoryRow[] }>({
    transactions: [],
    transfers: [],
  });
  const [cursor, setCursor] = useState<WalletHistoryCursor | null>(null);
  const [paging, setPaging] = useState(false);
  const [pageError, setPageError] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);

  // A new first page (or account) restarts the paging.
  const first = txQuery.data;
  useEffect(() => {
    setMore({ transactions: [], transfers: [] });
    setPageError(false);
    setCursor(
      first ? { transactions: first.nextPageParams, transfers: first.nextTransferPageParams } : null
    );
  }, [first]);

  const done = !cursor || (!cursor.transactions && !cursor.transfers);
  const loadMore = useCallback(async () => {
    if (!address || !cursor || done || paging) return;
    setPaging(true);
    setPageError(false);
    try {
      const page = normalizeHistory(await fetchPortfolioTransactions(address, PAGE, cursor));
      setMore((previous) => ({
        transactions: cursor.transactions
          ? [...previous.transactions, ...page.transactions]
          : previous.transactions,
        transfers: cursor.transfers
          ? [...previous.transfers, ...page.transfers]
          : previous.transfers,
      }));
      setCursor({
        transactions: cursor.transactions ? page.nextPageParams : null,
        transfers: cursor.transfers ? page.nextTransferPageParams : null,
      });
    } catch {
      setPageError(true);
    } finally {
      setPaging(false);
    }
  }, [address, cursor, done, paging]);

  // Next page at 400 from the end.
  useEffect(() => {
    const element = sentinel.current;
    if (!element || done || pageError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!desktop && entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '0px 0px 400px 0px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [desktop, done, pageError, loadMore]);

  const pending = usePendingSwap(address ?? null, wallet.chainId, () => {
    onToast?.(t.swapConfirmed);
    void txQuery.refetch();
  });

  const now = new Date();
  const rows = useMemo(
    () => [
      ...((tab === 'tx' ? first?.transactions : first?.transfers) ?? []),
      ...(tab === 'tx' ? more.transactions : more.transfers),
    ],
    [tab, first, more]
  );
  // Desktop: the toolbar's type and search narrow the loaded rows; the first 25 show, "Show more" adds 25.
  const filtered = useMemo(
    () => (desktop ? filterRows(rows, walletAddress, type, query) : rows),
    [desktop, rows, walletAddress, type, query]
  );
  const shown = useMemo(
    () => (desktop ? filtered.slice(0, limit) : filtered),
    [desktop, filtered, limit]
  );
  const groups = useMemo(() => groupByDay(shown, (row) => row.timestamp, new Date()), [shown]);
  const narrowed = desktop && (type !== 'all' || query.trim() !== '');
  const canShowMore = desktop && (filtered.length > limit || !done);
  const showMore = () => {
    setLimit((current) => current + DESKTOP_ROWS);
    if (filtered.length <= limit + DESKTOP_ROWS && !done) void loadMore();
  };

  const loading = !!address && txQuery.isPending;
  const failed = txQuery.isError || (!online && !first);
  const hasRows = rows.length > 0 || !!pending;
  const notice = failed ? (
    <Notice
      tone="warning"
      title={online ? t.loadFailedList : t.offline}
      action={{ label: catalog.common.retry, onClick: () => void txQuery.refetch() }}
    >
      {first ? t.showingLast : t.checkConnection}
    </Notice>
  ) : null;

  const changeTab = (next: ActivityTab) => {
    setTab(next);
    writeTab(next);
    setLimit(DESKTOP_ROWS);
    if (typeof window !== 'undefined') window.scrollTo?.({ top: 0 });
  };

  const pendingRow = pending ? (
    <JournalActivityRow intent={pending} onOpen={setResult} wording={t} />
  ) : null;
  const pagination = (
    <ActivityPagination
      canShowMore={canShowMore}
      paging={paging}
      pageError={pageError}
      onMore={showMore}
      onRetry={() => void loadMore()}
      wording={t}
      retry={catalog.common.retry}
    />
  );

  const todayLabel = dayLabel(now, now);
  const sections = [
    { value: 'tx', label: t.transactions },
    { value: 'transfers', label: t.transfers },
  ] as const;
  const types: readonly { value: ActivityType; label: string }[] = [
    { value: 'all', label: t.all },
    { value: 'sent', label: t.sent },
    { value: 'received', label: t.received },
  ];
  return (
    <div className="flex w-full flex-col pb-6">
      {desktop ? (
        <div data-ui="activity-toolbar" className="flex h-hit items-center gap-4 lg:h-9">
          <SegmentedControl
            label={t.sections}
            value={tab}
            options={sections}
            onChange={changeTab}
            className="h-button w-60 lg:h-9"
          />
          <div role="group" aria-label={t.typeFilter} className="flex items-center gap-2">
            {types.map((option) => (
              <Chip
                key={option.value}
                className="min-w-hit justify-center lg:min-w-0"
                selected={type === option.value}
                aria-pressed={type === option.value}
                onClick={() => {
                  setType(option.value);
                  setLimit(DESKTOP_ROWS);
                }}
              >
                {option.label}
              </Chip>
            ))}
          </div>
          <SearchField
            id="pax-activity-search"
            label={t.search}
            placeholder={t.search}
            autoComplete="off"
            value={query}
            onValueChange={(value) => {
              setQuery(value);
              setLimit(DESKTOP_ROWS);
            }}
            className="ml-auto h-hit w-60 py-0 lg:h-9"
          />
        </div>
      ) : (
        <div className="sticky top-0 z-10 bg-pax-bg">
          <UnderlineTabs label={t.sections} value={tab} options={sections} onChange={changeTab} />
        </div>
      )}

      {notice && (
        <div className="px-4 pt-6 desktop:px-0">
          {notice}
          {first && txQuery.dataUpdatedAt > 0 && (
            <p className={cn('mt-2 px-4 text-pax-mid', TYPE.footnote)}>
              {updatedLabel(txQuery.dataUpdatedAt)}
            </p>
          )}
        </div>
      )}

      {loading ? (
        <div
          className="flex flex-col gap-3 px-4 pt-6 desktop:px-0"
          role="status"
          aria-label={t.loading}
        >
          <Skeleton className="h-3 w-16" />
          <div className="flex flex-col gap-px overflow-hidden rounded-16 bg-pax-surface">
            {Array.from({ length: 6 }, (_, i) => (
              <RowCardSkeleton key={i} logo={40} className="rounded-none" />
            ))}
          </div>
        </div>
      ) : narrowed && shown.length === 0 ? (
        <ActivityEmptySearch
          more={canShowMore || paging || pageError}
          title={!done ? words.noLoadedMatch : t.searchEmpty}
        >
          {pagination}
        </ActivityEmptySearch>
      ) : !hasRows ? (
        failed ? null : (
          <div className="pt-8">
            <EmptyState
              icon="activity"
              title={tab === 'tx' ? t.emptyTransactions : t.emptyTransfers}
              subtitle={t.emptyHint}
            />
          </div>
        )
      ) : (
        <div className="flex flex-col gap-6 px-4 pt-6 desktop:px-0">
          {pendingRow && !narrowed && !groups.some((group) => group.label === todayLabel) && (
            <ListGroup eyebrow={todayLabel} label={todayLabel}>
              {pendingRow}
            </ListGroup>
          )}
          {groups.map((group) => (
            <ListGroup key={group.key} eyebrow={group.label} label={group.label}>
              {group.label === todayLabel && !narrowed && pendingRow}
              {group.rows.map((row, i) => (
                <TransactionRow
                  key={`${row.hash}-${i}`}
                  row={row}
                  walletAddress={walletAddress}
                  onClick={onTxDetail}
                  showSymbolInLabel={tab === 'transfers'}
                  paxPrice={paxPrice?.latest}
                  time={timeLabel(row.timestamp, now)}
                  wording={t}
                  locale={locale}
                />
              ))}
            </ListGroup>
          ))}
          <div ref={sentinel} aria-hidden="true" />
          {pagination}
          {!pageError && !paging && !canShowMore && done && first && !narrowed && (
            <p className={cn('pt-1 text-center text-pax-mid', TYPE.footnote)}>{t.noMore}</p>
          )}
        </div>
      )}
      {result && <SwapActivityResult intent={result} onClose={() => setResult(null)} />}
    </div>
  );
}
