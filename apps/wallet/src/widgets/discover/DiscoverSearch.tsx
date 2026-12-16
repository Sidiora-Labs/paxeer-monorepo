'use client';

import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Search } from 'lucide-react';
import {
  Avatar,
  Chip,
  EmptyState,
  ErrorState,
  Spinner,
  StatusPill,
  Button,
  SectionHeader,
} from '@/components/ui';
import { REGISTRATION_DURATION_1Y, isValidLabel, pnsConfigured } from '@/lib/pns';
import { configuredPnsController } from '@/widgets/pns/pnsRegistration';
import { usePnsSearch } from '@/widgets/pns/usePnsSearch';
import { useLocale } from '@/providers/LocaleProvider';
import { formatRawTokenAmount } from '@/lib/locale/formatters';
import { defineStorageRepository } from '@/platform/storage/registry';
import type { PnsController } from '@/widgets/pns/pnsRegistration';
import { DISCOVER_MESSAGES, matchApps, type DiscoverApp } from './discoverApps';
import { AppRow, TokenRankingRow, TokenRowSkeleton, type OpenDiscoverRow } from './RankedTokenList';
import { GroupRow, RowGroup } from './RowGroup';
import type { DiscoverTokens, DiscoverViewRow } from './discoverTokens';
import { getBrowserMessages } from '@/lib/locale/browser-messages';
import { browserAddress, handBrowserAddress } from '@/widgets/browser/BrowserChrome';
import { ShellCoreContext } from '@/widgets/shell/context';
import { parseRouteQuery } from '@/domains/shell';
import { browserConfigured } from '@/widgets/browser/openInBrowser';

const EMPTY_RECENTS: readonly string[] = [];

export const recentSearchesRepository = defineStorageRepository<readonly string[]>({
  id: 'discover-recent-searches',
  key: 'paxport:v1:discover-recent-searches',
  owner: 'discover',
  schema: 'SearchQuery[0..5]',
  version: 1,
  area: 'local',
  sensitivity: 'private-metadata',
  retention: 'Five most recent searches until cleared, logout, reset, or uninstall',
  quotaBytes: 16_384,
  migration: 'No persisted search history precedes this schema',
  resetOn: ['reset', 'logout', 'account-removal', 'uninstall'],
  corruption: 'reset-and-signal',
  prohibitedData: [
    'mnemonic',
    'private key',
    'unlock secret',
    'session capability',
    'authentication credential',
  ],
  fallback: () => EMPTY_RECENTS,
  parse: (input) => {
    if (
      !Array.isArray(input) ||
      input.length > 5 ||
      input.some((item) => typeof item !== 'string' || !item.trim() || item !== item.trim())
    )
      throw new TypeError('Invalid recent searches');
    if (new Set(input.map((item: string) => item.toLowerCase())).size !== input.length)
      throw new TypeError('Duplicate recent searches');
    return input;
  },
});

let recents: readonly string[] = EMPTY_RECENTS;
const recentListeners = new Set<() => void>();

function refreshRecents() {
  const stored = recentSearchesRepository.read();
  if (stored.length === recents.length && stored.every((item, index) => item === recents[index]))
    return;
  recents = stored;
  recentListeners.forEach((listener) => listener());
}

export function addRecentSearch(query: string): void {
  const value = query.trim();
  if (!value) return;
  recentSearchesRepository.update((current) =>
    [value, ...current.filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(0, 5)
  );
  refreshRecents();
}

export function clearRecentSearches(): void {
  recentSearchesRepository.remove();
  refreshRecents();
}

function subscribeRecents(listener: () => void): () => void {
  recentListeners.add(listener);
  refreshRecents();
  const changed = (event: StorageEvent) => {
    if (event.key === null || event.key === recentSearchesRepository.registration.key)
      refreshRecents();
  };
  window.addEventListener('storage', changed);
  window.addEventListener('pageshow', refreshRecents);
  return () => {
    recentListeners.delete(listener);
    window.removeEventListener('storage', changed);
    window.removeEventListener('pageshow', refreshRecents);
  };
}

export function useRecentSearches(): readonly string[] {
  return useSyncExternalStore(
    subscribeRecents,
    () => recents,
    () => EMPTY_RECENTS
  );
}

/* ------------------------------------------------------------------ matching */

/** Name and symbol by substring; token or pool address by prefix (at least 4 characters after 0x). */
export function matchTokens(rows: readonly DiscoverViewRow[], query: string): DiscoverViewRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const byAddress = /^0x[0-9a-f]{4,}$/.test(needle);
  const seen = new Set<string>();
  const out: DiscoverViewRow[] = [];
  for (const row of rows) {
    if (seen.has(row.key)) continue;
    const hit = byAddress
      ? row.tokenAddress.toLowerCase().startsWith(needle) ||
        (row.poolAddress ?? '').toLowerCase().startsWith(needle)
      : row.name.toLowerCase().includes(needle) || row.symbol.toLowerCase().includes(needle);
    if (hit) {
      seen.add(row.key);
      out.push(row);
    }
  }
  return out.slice(0, 50);
}

/** The label a query names, or null when it is not a valid .pax label. */
export function nameLabel(query: string): string | null {
  const label = query
    .trim()
    .toLowerCase()
    .replace(/\.pax$/, '');
  return label && isValidLabel(label) ? label : null;
}

function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return value === '' ? '' : settled;
}

/* ------------------------------------------------------------------ rows */

/** The Names row: availability of `<label>.pax` with its price. Mounted only while the label is valid. */
export function NameResult({
  label,
  online,
  onOpen,
  client,
}: {
  label: string;
  online: boolean;
  onOpen: (label: string) => void;
  client: PnsController;
}) {
  const { t } = useLocale();
  const [request, setRequest] = useState(0);
  return (
    <NameAvailability
      key={`${label}:${online}:${request}`}
      label={label}
      online={online}
      onOpen={onOpen}
      client={client}
      retry={() => setRequest((value) => value + 1)}
      retryLabel={t.common.retry}
    />
  );
}

function NameAvailability({
  label,
  online,
  onOpen,
  client,
  retry,
  retryLabel,
}: {
  label: string;
  online: boolean;
  onOpen: (label: string) => void;
  client: PnsController;
  retry: () => void;
  retryLabel: string;
}) {
  const search = usePnsSearch(client, online ? label : '', REGISTRATION_DURATION_1Y);
  const unavailable = Boolean(search.error);
  const status = !online ? (
    <NameSearchStatus label={label} state="offline" />
  ) : unavailable ? (
    <NameSearchStatus label={label} state="unavailable" />
  ) : search.searching || !search.result ? (
    <NameSearchStatus label={label} state="checking" />
  ) : search.result.available ? (
    <NameSearchStatus label={label} state="available" price={search.result.price.total} />
  ) : (
    <NameSearchStatus label={label} state="taken" />
  );
  return (
    <GroupRow
      onClick={online && !unavailable ? () => onOpen(label) : undefined}
      media={<Avatar size={40} initials={label.slice(0, 2).toUpperCase()} />}
      title={`${label}.pax`}
      titleClassName="font-semibold"
      sub={status}
      trailing={
        online && unavailable ? (
          <Button size="compact" variant="text" onClick={retry}>
            {retryLabel}
          </Button>
        ) : undefined
      }
      chevron={online && !unavailable}
    />
  );
}

export function NameSearchStatus({
  label,
  state,
  price,
}:
  | {
      label: string;
      state: 'offline' | 'unavailable' | 'checking' | 'taken';
      price?: never;
    }
  | {
      label: string;
      state: 'available';
      price: bigint;
    }) {
  const { locale, t } = useLocale();
  const words = DISCOVER_MESSAGES[locale];
  if (state === 'checking')
    return (
      <span className="inline-flex items-center gap-2 text-pax-secondary">
        <Spinner size={16} />
        {words.checking}
      </span>
    );
  if (state === 'available')
    return (
      <StatusPill role="success">
        {words.available.replace('{price}', formatRawTokenAmount(price.toString(), 18, locale))}
      </StatusPill>
    );
  if (state === 'taken')
    return <StatusPill role="warning">{words.taken.replace('{name}', label)}</StatusPill>;
  return (
    <StatusPill role={state === 'offline' ? 'warning' : 'danger'}>
      {state === 'offline' ? t.common.offline : words.nameUnavailable}
    </StatusPill>
  );
}

/** A result group: section title, "Show more" past three rows, the rows in one row group. */
function Group({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { locale } = useLocale();
  const words = DISCOVER_MESSAGES[locale];
  return (
    <section className="mt-section first-of-type:mt-0">
      <SectionHeader
        muted
        title={title}
        className="min-h-hit px-gutter desktop:px-4"
        action={
          count > 3
            ? { label: open ? words.showLess : words.showMore, onClick: onToggle }
            : undefined
        }
      />
      <div className="px-gutter desktop:px-0">
        <RowGroup label={title}>{children}</RowGroup>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the search state */

export function DiscoverSearch({
  query,
  onQuery,
  pool,
  trending,
  online,
  onOpenRow,
  onOpenApp,
  onOpenName,
  onOpenBrowser,
}: {
  query: string;
  onQuery: (value: string) => void;
  /** Rows of every loaded list (the current category and the trending prefetch of 50). */
  pool: DiscoverTokens[];
  trending: DiscoverTokens;
  online: boolean;
  onOpenRow: OpenDiscoverRow;
  onOpenApp: (app: DiscoverApp) => void;
  onOpenName: (label: string) => void;
  onOpenBrowser?: (address: string) => void;
}) {
  const { locale } = useLocale();
  const words = DISCOVER_MESSAGES[locale];
  const browserWords = getBrowserMessages(locale);
  const shell = useContext(ShellCoreContext);
  const browserRoute = parseRouteQuery({ name: 'browser' });
  const canOpenBrowser =
    browserConfigured() && Boolean(onOpenBrowser || (shell && browserRoute.ok));
  const pnsClient = useMemo(() => (pnsConfigured() ? configuredPnsController() : null), []);
  const recent = useRecentSearches();
  const settled = useDebounced(query, 250);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  useEffect(() => setExpanded({}), [settled]);

  const rows = useMemo(() => pool.flatMap((list) => list.rows), [pool]);
  const tokens = useMemo(() => matchTokens(rows, settled), [rows, settled]);
  const apps = useMemo(() => matchApps(settled), [settled]);
  const label = settled ? nameLabel(settled) : null;
  const names = label !== null && pnsConfigured();
  const address = canOpenBrowser ? browserAddress(settled) : null;
  const tokensLoading = pool.some((list) => list.status === 'loading') && tokens.length === 0;
  const tokensFailed = !online || pool.every((list) => list.status === 'failed');

  const remember = () => addRecentSearch(query);
  const openRow: OpenDiscoverRow = (row) => {
    remember();
    onOpenRow(row);
  };
  const openApp = (app: DiscoverApp) => {
    remember();
    onOpenApp(app);
  };

  if (!settled) {
    return (
      <div role="region" aria-label="Search results" className="pb-6 pt-3">
        {recent.length > 0 && (
          <section className="mb-section">
            <SectionHeader
              muted
              title={words.recent}
              className="min-h-hit px-gutter desktop:px-4"
              action={{ label: words.clear, onClick: clearRecentSearches }}
            />
            <div className="flex gap-2 overflow-x-auto px-gutter [scrollbar-width:none] desktop:px-0 [&::-webkit-scrollbar]:hidden">
              {recent.map((item) => (
                <Chip
                  key={item}
                  leading={<Search className="size-icon-sm" />}
                  onClick={() => onQuery(item)}
                >
                  {item}
                </Chip>
              ))}
            </div>
          </section>
        )}
        <SectionHeader muted title={words.trending} className="min-h-hit px-gutter desktop:px-4" />
        <div className="px-gutter desktop:px-0">
          {trending.rows.length === 0 && trending.status === 'loading' ? (
            <div className="overflow-hidden rounded-card bg-pax-card">
              {Array.from({ length: 5 }, (_, index) => (
                <TokenRowSkeleton key={index} />
              ))}
            </div>
          ) : trending.rows.length === 0 ? (
            <ErrorState
              title="Search is not available"
              message={
                online
                  ? 'The token list did not answer. Try again in a moment.'
                  : 'You are offline. Search needs a connection.'
              }
              onRetry={online ? trending.refetch : undefined}
              retrying={trending.fetching}
            />
          ) : (
            <RowGroup label={words.trending}>
              {trending.rows.slice(0, 5).map((row) => (
                <TokenRankingRow key={row.key} row={row} onOpen={openRow} />
              ))}
            </RowGroup>
          )}
        </div>
      </div>
    );
  }

  const tokensShown = expanded.tokens ? tokens : tokens.slice(0, 3);
  const appsShown = expanded.apps ? apps : apps.slice(0, 3);
  const showTokens = tokens.length > 0 || tokensLoading || tokensFailed;
  const nothing =
    !address && !names && apps.length === 0 && tokens.length === 0 && !tokensLoading && !tokensFailed;
  const announce = [
    names ? '1 name' : '',
    apps.length ? `${apps.length} apps` : '',
    tokens.length ? `${tokens.length} tokens` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div role="region" aria-label="Search results" className="pb-6 pt-3">
      <p aria-live="polite" className="sr-only">
        {nothing ? `No results for “${settled}”` : announce}
      </p>
      {nothing ? (
        <EmptyState
          icon="search"
          title={`No results for “${settled}”`}
          subtitle="Try a token name, a symbol, an address or a .pax name."
        />
      ) : (
        <>
          {address && (
            <Group title={browserWords.title} count={1} open={false} onToggle={() => undefined}>
              <GroupRow title={address} sub={browserWords.openBrowser} onClick={() => {
                if (onOpenBrowser) { onOpenBrowser(address); return; }
                if (shell && browserRoute.ok) {
                  handBrowserAddress(address);
                  shell.navigate(browserRoute.value);
                }
              }} chevron />
            </Group>
          )}
          {names && label && pnsClient && (
            <Group title={words.names} count={1} open={false} onToggle={() => undefined}>
              <NameResult
                label={label}
                client={pnsClient}
                online={online}
                onOpen={(value) => {
                  remember();
                  onOpenName(value);
                }}
              />
            </Group>
          )}
          {apps.length > 0 && (
            <Group
              title={words.apps}
              count={apps.length}
              open={Boolean(expanded.apps)}
              onToggle={() => setExpanded((value) => ({ ...value, apps: !value.apps }))}
            >
              {appsShown.map((app) => (
                <AppRow key={app.id} app={app} onOpen={openApp} />
              ))}
            </Group>
          )}
          {showTokens && (
            <Group
              title={words.tokens}
              count={tokens.length}
              open={Boolean(expanded.tokens)}
              onToggle={() => setExpanded((value) => ({ ...value, tokens: !value.tokens }))}
            >
              {tokens.length > 0 ? (
                tokensShown.map((row) => (
                  <TokenRankingRow key={row.key} row={row} onOpen={openRow} rank={false} />
                ))
              ) : tokensLoading ? (
                <li>
                  <TokenRowSkeleton rank={false} />
                  <TokenRowSkeleton rank={false} />
                </li>
              ) : (
                <li className="p-gutter">
                  <ErrorState
                    title="Token search is not available"
                    message={
                      online
                        ? 'The token list did not answer.'
                        : 'You are offline. Search needs a connection.'
                    }
                    onRetry={online ? () => pool.forEach((list) => list.refetch()) : undefined}
                  />
                </li>
              )}
            </Group>
          )}
        </>
      )}
    </div>
  );
}
