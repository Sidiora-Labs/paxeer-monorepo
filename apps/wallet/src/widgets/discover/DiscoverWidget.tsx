'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AtSign,
  BarChart3,
  Check,
  ChevronRight,
  Flame,
  LayoutGrid,
  MoreHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import { Button, Chip, SearchField, SectionHeader } from '@/components/ui';
import { Popover } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRankingsQuery, type RankingCategory } from '@/lib/queries/rankings';
import { useDiscoverListQuery } from '@/lib/discover';
import { useLocale } from '@/providers/LocaleProvider';
import { explorerUrl, openExplorerPath } from '@/lib/security/navigation';
import { useOpenInBrowser } from '@/widgets/browser/openInBrowser';
import { useFrame, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { handPnsQuery } from '@/widgets/pns/handoff';
import { DISCOVER_APPS, DISCOVER_MESSAGES } from './discoverApps';
import { discoverRows, type DiscoverRow } from './discoverRows';
import {
  categoryLabel,
  DISCOVER_CATEGORIES,
  useDiscoverCategory,
  viewRows,
  type DiscoverCategory,
  type DiscoverTokens,
} from './discoverTokens';
import { DiscoverCarousel } from './DiscoverCarousel';
import { FilterMenu, useOpenApp, type FilterOption } from './DiscoverParts';
import { DiscoverSearch, addRecentSearch } from './DiscoverSearch';
import { AppCard, AppRow, RankedTokenList, RankingTable } from './RankedTokenList';
import { RowGroup } from './RowGroup';

/* ------------------------------------------------------------------ the token reads (219: rows from both sources) */

type RankingRead = ReturnType<typeof useRankingsQuery>;
type ListRead = ReturnType<typeof useDiscoverListQuery>;

function useTokens(rankings: RankingRead, list: ListRead): DiscoverTokens {
  const discover = discoverRows(rankings, list);
  const rows = viewRows(discover.rows, rankings.data);
  const refetch = useCallback(() => {
    void rankings.refetch();
    void list.refetch();
  }, [rankings, list]);
  return {
    rows,
    status: discover.state,
    source: discover.source,
    stale: discover.source === 'ranking' && rankings.isError,
    updatedAt: rankings.dataUpdatedAt || list.dataUpdatedAt || null,
    fetching: rankings.isFetching || list.isFetching,
    refetch,
  };
}

/** Rows of a category for the Discover root (the first 10 of a request for 20). */
export function useDiscoverTokens(rankingCategory: RankingCategory): DiscoverTokens {
  const rankings = useRankingsQuery(rankingCategory);
  const list = useDiscoverListQuery(rankingCategory);
  return useTokens(rankings, list);
}

/** Rows of a category for the rankings page and the search prefetch (up to 50). */
export function useDiscoverTokensPage(rankingCategory: RankingCategory): DiscoverTokens {
  const rankings = useRankingsQuery(rankingCategory, 50);
  const list = useDiscoverListQuery(rankingCategory);
  return useTokens(rankings, list);
}

/** A ranked token opens Swap; a token known only to the explorer opens its explorer page. */
export function useOpenDiscoverRow(): (row: DiscoverRow) => void {
  const shell = useShell();
  const openInBrowser = useOpenInBrowser();
  return useCallback(
    (row: DiscoverRow) => {
      if (row.poolAddress !== null) {
        shell.navigate({ name: 'swap', token: row.tokenAddress });
        return;
      }
      const address = row.tokenAddress;
      const url = explorerUrl(`/token/${address}`);
      if (!url || !openInBrowser(url)) openExplorerPath(`/token/${address}`);
    },
    [shell, openInBrowser]
  );
}

/** Refetch once when the browser comes back online. */
export function useRefetchOnReconnect(online: boolean, refetch: () => void): void {
  const was = useRef(online);
  useEffect(() => {
    if (online && !was.current) refetch();
    was.current = online;
  }, [online, refetch]);
}

export const CATEGORY_OPTIONS: readonly FilterOption<DiscoverCategory>[] = DISCOVER_CATEGORIES.map(
  (entry) => ({
    value: entry.value,
    label: entry.label,
    icon: {
      trending: <Flame />,
      breakout: <Zap />,
      new: <Sparkles />,
      top_volume: <BarChart3 />,
      movers: <Activity />,
    }[entry.value],
  })
);

/** Shown above the rows while they are tokens known to the explorer. */
export const EXPLORER_NOTE = 'Tokens known to the explorer. Rankings are not available right now.';

export const DISCOVER_DISCLAIMER = 'Market data from Paxeer pools. Prices are indicative.';

/* ------------------------------------------------------------------ the tab root */

const SEARCH_OVERLAY = 'discover-search';

/** Categories shown as chips on the desktop; the rest sit in the "More" popover. */
const CHIP_CATEGORIES = 3;

/** Section title of the Discover root (13 uppercase muted), with an optional action at the end. */
function SectionTitle({
  title,
  action,
  className,
}: {
  title: string;
  action?: { label: string; onClick: () => void; attr?: string };
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex min-h-hit items-center justify-between gap-4 px-gutter desktop:px-4',
        className
      )}
    >
      <SectionHeader muted title={title} className="min-w-0 px-0" />
      {action && (
        <Button
          type="button"
          size="compact"
          variant="text"
          onClick={action.onClick}
          data-discover-see-all=""
          trailing={<ChevronRight aria-hidden="true" className="size-icon-sm" />}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}

export function DiscoverWidget() {
  const shell = useShell();
  return shell.interface === 'desktop' ? <DiscoverDesktop /> : <DiscoverPhone />;
}

function useDiscoverActions() {
  const shell = useShell();
  const openApp = useOpenApp();
  const openTokens = useCallback(() => shell.push({ name: 'discover-tokens' }), [shell]);
  const openNames = useCallback(
    (label = '') => {
      handPnsQuery(label, true);
      shell.push({ name: 'pns' });
    },
    [shell]
  );
  const openAnyApp = openApp;
  return { openTokens, openNames, openAnyApp };
}

/* ------------------------------------------------------------------ phone */

function DiscoverPhone() {
  const shell = useShell();
  const { t } = useLocale();
  const frame = useFrame();
  const online = useOnlineStatus();
  const openRow = useOpenDiscoverRow();
  const { openTokens, openNames, openAnyApp } = useDiscoverActions();
  const [rankingCategory, setRankingCategory] = useDiscoverCategory();
  const tokens = useDiscoverTokens(rankingCategory);
  const searching = shell.location.overlay === SEARCH_OVERLAY;
  // The search state prefetches the trending list of 50; it is read only while the state is open.
  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  const appsHeader = useRef<HTMLDivElement>(null);
  const closeSearch = useRef<(() => void) | null>(null);
  const leavingSearch = useRef(false);
  const savedScroll = useRef(0);

  useRefetchOnReconnect(online, tokens.refetch);

  const changeQuery = useCallback((value: string) => {
    queryRef.current = value;
    setQuery(value);
  }, []);

  const enterSearch = useCallback(() => {
    if (shell.location.overlay === SEARCH_OVERLAY) return;
    leavingSearch.current = false;
    savedScroll.current = frame.scrollRef.current?.scrollTop ?? 0;
    closeSearch.current = shell.openOverlay(SEARCH_OVERLAY);
  }, [shell, frame.scrollRef]);

  const cancelSearch = useCallback(() => {
    if (shell.location.overlay !== SEARCH_OVERLAY || leavingSearch.current) return;
    leavingSearch.current = true;
    const close = closeSearch.current;
    closeSearch.current = null;
    if (close) close();
    else if (shell.location.overlay === SEARCH_OVERLAY) shell.pop();
  }, [shell]);

  // Leaving the state by any path (the bar's Cancel, history back, a result tap): clear, restore the scroll.
  const wasSearching = useRef(searching);
  useEffect(() => {
    if (searching && !wasSearching.current) leavingSearch.current = false;
    if (wasSearching.current && !searching) {
      closeSearch.current = null;
      changeQuery('');
      (document.activeElement as HTMLElement | null)?.blur?.();
      const scroller = frame.scrollRef.current;
      const top = savedScroll.current;
      requestAnimationFrame(() => scroller?.scrollTo({ top }));
    }
    wasSearching.current = searching;
    shell.setTabBarHidden(SEARCH_OVERLAY, false);
  }, [searching, frame.scrollRef, shell, changeQuery]);

  useEffect(() => () => shell.setTabBarHidden(SEARCH_OVERLAY, false), [shell]);

  useShellHeader(
    {
      variant: 'root-search',
      title: 'Discover',
      largeTitle: true,
      search: {
        value: query,
        placeholder: 'Search apps, tokens, names',
        onChange: changeQuery,
        onFocusChange: (focused) => {
          if (focused) enterSearch();
          // The bar's Cancel clears the field, then leaves it: an empty field that loses focus ends the state.
          else if (queryRef.current === '') cancelSearch();
          shell.setTabBarHidden(SEARCH_OVERLAY, focused);
        },
      },
      trailing: explorerUrl()
        ? [
            {
              icon: 'explorer',
              label: t.settings.viewOnExplorer,
              onPress: () => openExplorerPath(''),
            },
          ]
        : [],
    },
    [query, enterSearch, cancelSearch, changeQuery, shell, t]
  );

  const scrollToApps = () => {
    const scroller = frame.scrollRef.current;
    const section = appsHeader.current;
    const header = scroller
      ?.closest('[data-frame-id]')
      ?.querySelector<HTMLElement>('header[data-shell-header="root-search"]');
    if (!scroller || !section || !header) return;

    const gap = parseFloat(getComputedStyle(section).marginTop) || 0;
    const top =
      scroller.scrollTop +
      section.getBoundingClientRect().top -
      header.getBoundingClientRect().bottom -
      gap;
    scroller.scrollTo({
      top: Math.max(0, top),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return (
    <div data-view="discover">
      {searching && (
        <SearchState
          query={query}
          onQuery={changeQuery}
          current={tokens}
          online={online}
          onOpenRow={(row) => {
            cancelSearch();
            openRow(row);
          }}
          onOpenApp={(app) => {
            cancelSearch();
            if (app.target.kind === 'names') window.setTimeout(() => openNames(''), 0);
            else openAnyApp(app);
          }}
          onOpenName={(label) => {
            cancelSearch();
            window.setTimeout(() => openNames(label), 0);
          }}
        />
      )}
      <div hidden={searching} className="pb-section">
        <div className="mt-2 flex gap-2 overflow-x-auto px-gutter [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Chip leading={<BarChart3 className="size-icon-sm" />} onClick={openTokens}>
            Tokens
          </Chip>
          <Chip leading={<LayoutGrid className="size-icon-sm" />} onClick={scrollToApps}>
            Apps
          </Chip>
          <Chip leading={<AtSign className="size-icon-sm" />} onClick={() => openNames('')}>
            Names
          </Chip>
        </div>

        <div className="mt-4">
          <DiscoverCarousel onOpen={openAnyApp} />
        </div>

        <SectionTitle
          className="mt-section"
          title="Top tokens"
          action={{ label: 'See all', onClick: openTokens }}
        />
        <div className="mb-3 px-gutter">
          <FilterMenu
            overlayId="discover-category"
            label={`Category: ${categoryLabel(rankingCategory)}`}
            text={categoryLabel(rankingCategory)}
            options={CATEGORY_OPTIONS}
            value={rankingCategory}
            onSelect={setRankingCategory}
            disabled={tokens.source === 'explorer'}
          />
        </div>
        <RankedTokenList
          className="px-gutter"
          tokens={tokens}
          count={10}
          online={online}
          onOpen={openRow}
          categoryEmpty={rankingCategory !== 'trending'}
          note={EXPLORER_NOTE}
        />

        <div
          ref={appsHeader}
          className="mt-section scroll-mt-[calc(var(--shell-header-h)+var(--size-large-title)+var(--size-header)+var(--space-2)+var(--space-section))]"
        >
          <SectionTitle title="Apps" />
        </div>
        <RowGroup label="Apps" className="px-gutter">
          {DISCOVER_APPS.map((app) => (
            <AppRow key={app.id} app={app} onOpen={openAnyApp} />
          ))}
        </RowGroup>

        <p className="mt-section px-gutter text-center text-footnote text-pax-tertiary">
          {DISCOVER_DISCLAIMER}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ desktop */

/** Category chips (32) and the rest in a "More" popover of 320. */
export function CategoryChips({
  value,
  onSelect,
  disabled = false,
}: {
  value: DiscoverCategory;
  onSelect: (value: DiscoverCategory) => void;
  disabled?: boolean;
}) {
  const [more, setMore] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const shown = CATEGORY_OPTIONS.slice(0, CHIP_CATEGORIES);
  const rest = CATEGORY_OPTIONS.slice(CHIP_CATEGORIES);
  const restSelected = rest.find((option) => option.value === value);
  return (
    <div
      role="group"
      aria-label="Token category"
      className="flex flex-wrap items-center gap-2"
      data-discover-categories=""
    >
      {shown.map((option) => (
        <Chip
          key={option.value}
          selected={option.value === value}
          disabled={disabled}
          aria-pressed={option.value === value}
          onClick={() => onSelect(option.value)}
        >
          {option.label}
        </Chip>
      ))}
      {rest.length > 0 && (
        <span ref={anchor} className="inline-flex">
          <Chip
            variant="filter"
            disabled={disabled}
            selected={Boolean(restSelected)}
            aria-haspopup="dialog"
            aria-expanded={more}
            onClick={() => setMore((open) => !open)}
            leading={restSelected ? undefined : <MoreHorizontal className="size-icon-sm" />}
            data-discover-more=""
          >
            {restSelected ? restSelected.label : 'More'}
          </Chip>
        </span>
      )}
      <Popover
        open={more && !disabled}
        onClose={() => setMore(false)}
        anchor={anchor}
        width={320}
        label="More categories"
      >
        <ul className="py-1">
          {rest.map((option) => {
            const selected = option.value === value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => {
                    onSelect(option.value);
                    setMore(false);
                  }}
                  className="flex h-row-settings w-full items-center gap-3 px-gutter text-left text-body text-pax-primary outline-none transition-colors duration-fast hover:bg-pax-state-hover kbd:focus-visible:shadow-focus-inset [&_svg]:size-glyph"
                >
                  <span className="shrink-0 text-pax-secondary">{option.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {selected && (
                    <Check aria-hidden="true" className="shrink-0 text-pax-action-text" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </Popover>
    </div>
  );
}

function DiscoverDesktop() {
  const { locale, t } = useLocale();
  const online = useOnlineStatus();
  const openRow = useOpenDiscoverRow();
  const { openTokens, openNames, openAnyApp } = useDiscoverActions();
  const [rankingCategory, setRankingCategory] = useDiscoverCategory();
  const tokens = useDiscoverTokens(rankingCategory);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  useRefetchOnReconnect(online, tokens.refetch);

  // The page heading (h1) and the explorer action beside it are drawn by the shell.
  useShellHeader(
    {
      variant: 'root-search',
      title: 'Discover',
      trailing: explorerUrl()
        ? [
            {
              icon: 'explorer',
              label: t.settings.viewOnExplorer,
              onPress: () => openExplorerPath(''),
            },
          ]
        : [],
    },
    [t]
  );

  const searching = searchFocused || query !== '';
  const leaveSearch = () => {
    setQuery('');
    setSearchFocused(false);
  };

  return (
    <div data-view="discover" className="pb-section">
      <div
        onFocusCapture={() => setSearchFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setSearchFocused(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && searching) {
            event.preventDefault();
            event.stopPropagation();
            leaveSearch();
            document.getElementById('discover-search')?.blur();
          }
        }}
      >
        <div className="max-w-form">
          <SearchField
            id="discover-search"
            label="Search apps, tokens, names"
            placeholder="Search apps, tokens, names"
            value={query}
            onValueChange={setQuery}
            enterKeyHint="search"
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                addRecentSearch(query);
              }
            }}
          />
        </div>

        {searching && (
          <div className="max-w-form" data-discover-results="">
            <SearchState
              query={query}
              onQuery={setQuery}
              current={tokens}
              online={online}
              onOpenRow={(row) => {
                leaveSearch();
                openRow(row);
              }}
              onOpenApp={(app) => {
                leaveSearch();
                openAnyApp(app);
              }}
              onOpenName={(label) => {
                leaveSearch();
                openNames(label);
              }}
            />
          </div>
        )}
      </div>
      {!searching && (
        <>
          <div className="mt-section">
            <DiscoverCarousel onOpen={openAnyApp} />
          </div>

          <SectionTitle className="mt-section" title="Apps" />
          <ul
            aria-label="Apps"
            className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
          >
            {DISCOVER_APPS.map((app) => (
              <li key={app.id} className="flex">
                <AppCard app={app} onOpen={openAnyApp} />
              </li>
            ))}
          </ul>

          <SectionTitle
            className="mt-section"
            title={DISCOVER_MESSAGES[locale].rankings}
            action={{ label: 'See all', onClick: openTokens }}
          />
          <div className="mb-4 mt-3">
            <CategoryChips
              value={rankingCategory}
              onSelect={setRankingCategory}
              disabled={tokens.source === 'explorer'}
            />
          </div>
          <RankedTokenList
            tokens={tokens}
            count={10}
            online={online}
            onOpen={openRow}
            categoryEmpty={rankingCategory !== 'trending'}
            note={EXPLORER_NOTE}
            table={(rows) => <RankingTable rows={rows} onOpen={openRow} />}
          />

          <p className="mt-section text-footnote text-pax-tertiary">{DISCOVER_DISCLAIMER}</p>
        </>
      )}
    </div>
  );
}

/** The search state body; mounts the trending prefetch of 50 only while open. */
function SearchState({
  query,
  onQuery,
  current,
  online,
  onOpenRow,
  onOpenApp,
  onOpenName,
}: {
  query: string;
  onQuery: (value: string) => void;
  current: DiscoverTokens;
  online: boolean;
  onOpenRow: (row: DiscoverRow) => void;
  onOpenApp: Parameters<typeof DiscoverSearch>[0]['onOpenApp'];
  onOpenName: (label: string) => void;
}) {
  const trending = useDiscoverTokensPage('trending');
  const pool = useMemo(() => [trending, current], [trending, current]);
  return (
    <DiscoverSearch
      query={query}
      onQuery={onQuery}
      pool={pool}
      trending={trending}
      online={online}
      onOpenRow={onOpenRow}
      onOpenApp={onOpenApp}
      onOpenName={onOpenName}
    />
  );
}
