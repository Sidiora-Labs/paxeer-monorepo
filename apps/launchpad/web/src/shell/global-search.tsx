'use client';
import { useWalletAddress } from '@/shell/use-wallet-address';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { normalizeAddress } from '@/core/app-foundation/navigation';
import { useStatsBatch, statsByPool } from '@/core/market/use-stats-batch';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';
import { AgeChip, PercentPill } from '@/ui/primitives';
import { SheetHandle } from '@/ui/primitives/sheet';
import { useWatchlist } from '@/hooks/ui/use-watchlist';
import { shortAddress } from '@/utils/format';
import {
  useHotCoins,
  useSearchResults,
  useRecentViewed,
  setSearchPersistenceConsent,
  type RecentItem,
  type TopTraders,
} from './use-global-search';
import {
  CoinRow,
  KeyHints,
  PaletteInput,
  PaletteSection,
  PaletteStatus,
  PersonRow,
  SearchTrigger,
  UsersGroupBody,
  WalletRow,
  hotToSelect,
  recentToSelect,
  resultToSelect,
  useShortcutLabel,
  type SelectArgs,
} from './global-search-parts';
import {
  CardSkeletons,
  CardStrip,
  CoinCard,
  DiscoverChips,
  StripNote,
  TopTradersSource,
  TraderCard,
  pageStrip,
  type DiscoverMode,
} from './global-search-strip';
import { createSingleMount } from './single-mount';
import { marketCapRaw, statsChange } from '@/core/market/pool-stats-display';
import { navigateTerminalPath, rememberTerminalPreview } from '@/widgets/terminal/terminal-navigation';
import { terminalPoolPath } from '@/widgets/terminal/sub-nav';

/**
 * "Clear" of the recent list: a small text control in the section's heading line. On phones it keeps
 * that line's height and takes a 44 px hit area instead of the 44 px minimum box.
 */
export function RecentClearAction({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-keeps-size
      className="sl-hit-area shrink-0 rounded-xs text-sm font-medium text-text-muted hover:text-text"
    >
      Clear
    </button>
  );
}

// ── Palette open state (one dialog, many triggers) ───────────────────────────

let paletteOpen = false;
const paletteListeners = new Set<() => void>();
function emitPalette() {
  for (const listener of paletteListeners) listener();
}
function subscribePalette(listener: () => void) {
  paletteListeners.add(listener);
  return () => {
    paletteListeners.delete(listener);
  };
}
export function openSearchPalette() {
  if (!paletteOpen) {
    paletteOpen = true;
    emitPalette();
  }
}
export function closeSearchPalette() {
  if (paletteOpen) {
    paletteOpen = false;
    emitPalette();
  }
}
function toggleSearchPalette() {
  paletteOpen = !paletteOpen;
  emitPalette();
}
const usePaletteOwner = createSingleMount();

function coinPath(address: string): string {
  return '/coin/' + normalizeAddress(address);
}
function profilePath(address: string): string {
  return '/profile/' + normalizeAddress(address);
}
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

interface PaletteItem {
  id: string;
  run: () => void;
  disabled?: boolean;
}

/**
 * GlobalSearch: a trigger shaped like the search input plus the command palette.
 * Any number of triggers may be mounted; the first one owns the dialog and the
 * Cmd/Ctrl-K listener. Coins come from IF_SEARCH (pool and token), users from
 * the same operation with type=profile, whose real 412 renders as unavailable.
 */
export default function GlobalSearch({
  privateMode = false,
  compact = false,
}: {
  privateMode?: boolean;
  compact?: boolean;
}) {
  const owner = usePaletteOwner();
  const open = useSyncExternalStore(
    subscribePalette,
    () => paletteOpen,
    () => false
  );
  const shortcut = useShortcutLabel();
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!owner) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        toggleSearchPalette();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [owner]);

  return (
    <>
      <SearchTrigger
        onOpen={openSearchPalette}
        shortcut={shortcut}
        triggerRef={triggerRef}
        compact={compact}
      />
      {owner ? <SearchPalette open={open} privateMode={privateMode} shortcut={shortcut} /> : null}
    </>
  );
}

function SearchPalette({
  open,
  privateMode,
  shortcut,
}: {
  open: boolean;
  privateMode: boolean;
  shortcut: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [remember, setRemember] = useState(false);
  const [pasteState, setPasteState] = useState<'idle' | 'denied' | 'empty'>('idle');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [mode, setMode] = useState<DiscoverMode>('coins');
  const [traders, setTraders] = useState<TopTraders>({ state: 'loading' });
  useEffect(() => {
    setSearchPersistenceConsent(remember, privateMode);
  }, [remember, privateMode]);

  const { coins: hotCoins, loading: hotLoading, showingNewest } = useHotCoins(8, { newestWhenEmpty: true, enabled: open && query.trim().length < 2 });
  const {
    coins,
    users,
    isLoading: searching,
    error,
    refetch,
  } = useSearchResults(open ? query : '');
  const { recent, refresh, clear, push } = useRecentViewed();
  const watchlist = useWatchlist();
  const trimmed = query.trim();
  const showIdle = trimmed.length < 2;
  const saving = remember && !privateMode;
  const shownRecent = useMemo(() => (saving ? recent : []), [saving, recent]);
  // One stats read for the rows on screen: the results while typing, the recent coins when idle.
  const pools = useMemo(
    () =>
      (showIdle
        ? shownRecent.map((item) => item.address)
        : coins.flatMap((row) => (row.pool_address ? [row.pool_address] : []))
      ).slice(0, 50),
    [showIdle, shownRecent, coins]
  );
  const stats = useStatsBatch(open ? pools : []);
  const statsMap = useMemo(() => statsByPool(stats.data), [stats.data]);

  useEffect(() => {
    if (open) {
      refresh();
      setActiveIndex(-1);
      setPasteState('idle');
    } else {
      setQuery('');
      setActiveIndex(-1);
    }
  }, [open, refresh]);
  useEffect(() => {
    const reset = () => {
      setQuery('');
      setActiveIndex(-1);
      setRemember(false);
      closeSearchPalette();
    };
    window.addEventListener('kindle:private-state-cleared', reset);
    return () => window.removeEventListener('kindle:private-state-cleared', reset);
  }, []);

  const navigate = useCallback(
    (destination: string) => {
      router.push(destination);
      closeSearchPalette();
    },
    [router]
  );
  const handleSelect = useCallback(
    (args: SelectArgs) => {
      let pool = '';
      try {
        if (args.poolAddress) pool = normalizeAddress(args.poolAddress);
        if (args.tokenAddress) normalizeAddress(args.tokenAddress);
      } catch {
        return;
      }
      if (!pool) return;
      try {
        push({
          address: pool,
          ...(args.tokenAddress ? { tokenAddress: args.tokenAddress } : {}),
          name: args.name,
          symbol: args.symbol,
          logo: args.logo,
          marketCap: args.marketCap,
          ts: Date.now(),
        } as RecentItem);
      } catch {
        return;
      }
      if (pathname === '/terminal' || pathname?.startsWith('/terminal/')) {
        rememberTerminalPreview({
          poolAddress: pool,
          tokenAddress: args.tokenAddress ?? null,
          name: args.name,
          symbol: args.symbol,
          image: args.logo,
          mcapRaw: args.marketCap || null,
        });
        navigateTerminalPath(terminalPoolPath(pool));
        closeSearchPalette();
      } else {
        navigate(coinPath(pool));
      }
    },
    [pathname, push, navigate]
  );

  const addressQuery = useWalletAddress(trimmed, coins);
  const stripCoins = useMemo(() => hotCoins.slice(0, 8), [hotCoins]);
  const stripTraders = useMemo(() => (traders.state === 'ready' ? traders.traders : []), [traders]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    if (showIdle) {
      if (mode === 'coins')
        for (const coin of stripCoins)
          list.push({ id: `hot:${coin.poolAddress}`, run: () => handleSelect(hotToSelect(coin)) });
      else
        for (const trader of stripTraders)
          list.push({ id: `trader:${trader.wallet}`, run: () => navigate(profilePath(trader.wallet)) });
      for (const item of shownRecent)
        list.push({ id: `recent:${item.address}`, run: () => handleSelect(recentToSelect(item)) });
      return list;
    }
    for (const row of coins.slice(0, 20)) {
      const mcap = row.pool_address ? marketCapRaw(statsMap.get(row.pool_address)) : null;
      list.push({
        id: `coin:${row.identity}`,
        disabled: !row.pool_address,
        run: () => handleSelect(resultToSelect(row, mcap)),
      });
    }
    if (addressQuery)
      list.push({ id: 'wallet:' + addressQuery, run: () => navigate(profilePath(addressQuery)) });
    if (users.state === 'ready')
      for (const user of users.items)
        list.push({ id: `user:${user.identity}`, run: () => navigate(profilePath(user.wallet)) });
    return list;
  }, [showIdle, mode, stripCoins, stripTraders, shownRecent, coins, users, addressQuery, statsMap, handleSelect, navigate]);

  const optionId = (id: string) => `${listId}-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const activeId =
    activeIndex >= 0 && items[activeIndex] ? optionId(items[activeIndex].id) : undefined;
  useEffect(() => {
    if (activeIndex >= items.length) setActiveIndex(items.length ? items.length - 1 : -1);
  }, [items.length, activeIndex]);
  useEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!items.length) return;
      setActiveIndex((index) =>
        event.key === 'ArrowDown'
          ? (index + 1) % items.length
          : index <= 0
            ? items.length - 1
            : index - 1
      );
    } else if (event.key === 'Home' && items.length) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && items.length) {
      event.preventDefault();
      setActiveIndex(items.length - 1);
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      const target = activeIndex >= 0 ? items[activeIndex] : items.find((item) => !item.disabled);
      if (target && !target.disabled) {
        event.preventDefault();
        target.run();
      }
    }
  };

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setPasteState('empty');
        inputRef.current?.focus();
        return;
      }
      setPasteState('idle');
      setQuery(text.slice(0, 80));
      setActiveIndex(-1);
      if (ADDRESS.test(text)) {
        const lower = text.toLowerCase();
        const match = coins.find((row) => row.pool_address === lower);
        if (match) navigate(coinPath(lower));
      }
    } catch {
      setPasteState('denied');
      inputRef.current?.focus();
    }
  };

  const userCount = users.state === 'ready' ? users.items.length : 0;
  const star = (pool: string | undefined) =>
    pool
      ? { starred: watchlist.check(pool), onToggleStar: () => watchlist.toggle(pool) }
      : {};
  const coinDetail = (pool: string | undefined, createdAt?: number | null) => {
    if (createdAt) return <AgeChip iso={createdAt} className="text-sm text-text-muted" />;
    const change = pool ? statsChange(statsMap.get(pool), '24h').value : null;
    return change === null ? undefined : <PercentPill value={change} variant="text" size="md" />;
  };
  const coinsLabel = showingNewest ? 'Newest' : 'Trending';

  return (
    <ModalDialog
      open={open}
      onClose={closeSearchPalette}
      aria-label="Search coins and users"
      data-slot="search-palette"
      className="sl-sheet sl-floating flex-col overflow-hidden max-md:h-[var(--sl-drawer-max-height)] md:mt-[calc(var(--sl-header-height)+var(--sl-space-1))] md:mb-auto md:max-h-[calc(100dvh-var(--sl-header-height)-var(--sl-space-12))] md:w-[calc(var(--sl-modal-width-md)+var(--sl-space-12)+var(--sl-space-8))] md:max-w-[calc(100%-var(--sl-space-6))] md:rounded-md"
    >
      <SheetHandle phoneOnly />
      <PaletteInput
        variant="row"
        value={query}
        onChange={(value) => {
          setQuery(value);
          setActiveIndex(-1);
        }}
        inputRef={inputRef}
        onKeyDown={onKeyDown}
        listId={listId}
        activeId={activeId}
        onPaste={() => {
          void paste();
        }}
        pasteState={pasteState}
        onClose={closeSearchPalette}
      />
      <div
        role="listbox"
        id={listId}
        aria-label="Search results"
        aria-busy={(showIdle ? (mode === 'coins' ? hotLoading : traders.state === 'loading') : searching) || undefined}
        className="flex min-h-[calc(var(--sl-touch-target-min)*6)] flex-auto flex-col gap-6 overflow-y-auto px-4 pb-4 pt-4"
      >
        {showIdle ? (
          <>
            <div data-slot="discover" className="flex shrink-0 flex-col gap-3">
              <DiscoverChips
                mode={mode}
                coinsLabel={coinsLabel}
                onMode={(next) => {
                  setMode(next);
                  setActiveIndex(-1);
                  stripRef.current?.scrollTo?.({ left: 0 });
                }}
                onPage={(direction) => pageStrip(stripRef.current, direction)}
              />
              {mode === 'traders' ? <TopTradersSource onChange={setTraders} /> : null}
              <CardStrip
                label={mode === 'coins' ? `${coinsLabel} coins` : 'Top traders'}
                stripRef={stripRef}
                busy={mode === 'coins' ? hotLoading : traders.state === 'loading'}
              >
                {mode === 'coins' ? (
                  stripCoins.length ? (
                    stripCoins.map((coin) => (
                      <CoinCard
                        key={coin.poolAddress}
                        id={optionId(`hot:${coin.poolAddress}`)}
                        active={activeId === optionId(`hot:${coin.poolAddress}`)}
                        coin={coin}
                        onSelect={() => handleSelect(hotToSelect(coin))}
                      />
                    ))
                  ) : hotLoading ? (
                    <CardSkeletons />
                  ) : (
                    <StripNote>No coins to show yet</StripNote>
                  )
                ) : traders.state === 'loading' ? (
                  <CardSkeletons />
                ) : traders.state === 'unavailable' ? (
                  <StripNote>Top traders aren&apos;t available right now</StripNote>
                ) : stripTraders.length ? (
                  stripTraders.map((trader) => (
                    <TraderCard
                      key={trader.wallet}
                      id={optionId(`trader:${trader.wallet}`)}
                      active={activeId === optionId(`trader:${trader.wallet}`)}
                      trader={trader}
                      onSelect={() => navigate(profilePath(trader.wallet))}
                    />
                  ))
                ) : (
                  <StripNote>No traders yet</StripNote>
                )}
              </CardStrip>
            </div>
            <PaletteSection
              label="Recently viewed"
              action={saving && shownRecent.length ? <RecentClearAction onClick={clear} /> : null}
            >
              {!saving ? (
                <p data-slot="saving-off" className="px-2 text-sm text-text-muted">
                  {privateMode ? (
                    'Recent coins are not kept in private mode'
                  ) : (
                    <>
                      Recent coins are not kept on this device.{' '}
                      <button
                        type="button"
                        onClick={() => setRemember(true)}
                        className="font-medium text-text underline-offset-2 hover:underline"
                      >
                        Turn on saving
                      </button>
                    </>
                  )}
                </p>
              ) : shownRecent.length ? (
                shownRecent.map((item) => (
                  <CoinRow
                    key={item.address}
                    id={optionId(`recent:${item.address}`)}
                    active={activeId === optionId(`recent:${item.address}`)}
                    tokenAddress={item.tokenAddress}
                    name={item.name}
                    symbol={item.symbol}
                    logo={item.logo}
                    mcapRaw={
                      marketCapRaw(statsMap.get(item.address)) ??
                      (item.marketCap && item.marketCap !== '0' ? item.marketCap : null)
                    }
                    address={item.address}
                    kind="pool"
                    detail={coinDetail(item.address)}
                    {...star(item.address)}
                    onSelect={() => handleSelect(recentToSelect(item))}
                  />
                ))
              ) : (
                <p className="px-2 text-sm text-text-muted">
                  Coins you open show up here.{' '}
                  <button
                    type="button"
                    onClick={() => setRemember(false)}
                    className="font-medium text-text underline-offset-2 hover:underline"
                  >
                    Turn off saving
                  </button>
                </p>
              )}
            </PaletteSection>
          </>
        ) : (
          <>
            <PaletteStatus
              loading={searching}
              error={error}
              coinCount={coins.length}
              userCount={userCount}
              onRetry={refetch}
              query={query}
              walletAvailable={Boolean(addressQuery)}
            />
            <PaletteSection label="Coins">
              {coins.length ? (
                coins.slice(0, 20).map((row) => {
                  const id = optionId(`coin:${row.identity}`);
                  const mcap = row.pool_address ? marketCapRaw(statsMap.get(row.pool_address)) : null;
                  const address = row.kind === 'pool' ? row.pool_address : row.token_address;
                  return (
                    <CoinRow
                      key={row.identity}
                      id={id}
                      active={activeId === id}
                      tokenAddress={row.token_address}
                      name={row.name}
                      symbol={row.symbol}
                      logo={row.images.logo}
                      mcapRaw={mcap}
                      address={address}
                      kind={row.kind}
                      disabled={!row.pool_address}
                      detail={coinDetail(row.pool_address)}
                      {...star(row.pool_address)}
                      onSelect={() => handleSelect(resultToSelect(row, mcap))}
                    />
                  );
                })
              ) : !searching && !error ? (
                <p className="px-2 text-sm text-text-muted">
                  {trimmed ? `No coins match "${trimmed}"` : 'No coins found'}
                </p>
              ) : null}
            </PaletteSection>
            {addressQuery ? (
              <PaletteSection label="Wallet">
                <WalletRow
                  id={optionId('wallet:' + addressQuery)}
                  active={activeId === optionId('wallet:' + addressQuery)}
                  title={`Open wallet ${shortAddress(addressQuery, 6, 4)}`}
                  detail="View profile"
                  onSelect={() => navigate(profilePath(addressQuery))}
                />
              </PaletteSection>
            ) : null}
            <PaletteSection label="People">
              {users.state === 'ready'
                ? users.items.map((user) => {
                    const id = optionId(`user:${user.identity}`);
                    return (
                      <PersonRow
                        key={user.identity}
                        id={id}
                        active={activeId === id}
                        label={user.label}
                        wallet={user.wallet}
                        onSelect={() => navigate(profilePath(user.wallet))}
                      />
                    );
                  })
                : null}
              {searching ? null : <UsersGroupBody users={users} onRetry={refetch} />}
            </PaletteSection>
          </>
        )}
      </div>
      <KeyHints shortcut={shortcut} />
    </ModalDialog>
  );
}
