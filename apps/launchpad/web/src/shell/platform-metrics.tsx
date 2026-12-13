'use client';

import { usePathname } from 'next/navigation';
import { RegionBoundary } from './region-boundary';
import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { useOperations } from '@/core/market/operations';
import { dataAsOfLabel, dataAsOfTime, fetchPlatformMetricsV2, platformAsOf, type PlatformMetricsV2 } from '@/core/market/platform-metrics';
import { toUnsupported } from '@/core/market/unsupported';
import { marketRetryPolicy } from '@/core/cache-policy';
import { isTransientError } from '@/core/transient-retry';
import { technicalDetail } from '@/core/user-facing-error';
import { followPlatformCommits } from '@/core/market/platform-commits';
import { useMarketClient } from '@/core/market/client';
import { UnavailableState } from '@/ui/primitives';
import { CookiePreferencesButton } from '@/ui/shared/cookie-banner';
import { formatCount, formatCompactUsd } from '@/utils/format';
import { COMPANY_NAME } from '@/core/brand';

const OPERATION = 'IF_PLATFORM';

/** One footer figure; `value` null renders the unavailable treatment, with `operation` naming the v2 field the envelope lacked. */
export interface FooterMetric {
  label: string;
  value: string | null;
  operation: string | null;
  /** A windowed (24h) figure: while the envelope is stale it reads as of the source time, not as a current value. */
  windowed?: true;
}

const pending = (field: string) => `${OPERATION} (${field})`;

/**
 * The six footer figures from IF_PLATFORM (interface 2.2.0): volume, total
 * market cap (totalMarketCapUsdlRaw, the sum of pool total-supply
 * valuations), trades, traders (activeWallets), coins launched (pools) and
 * new today (newPools). A field an older producer does not send stays
 * unavailable, never a guessed number.
 */
export function platformFooterItems(data: PlatformMetricsV2): FooterMetric[] {
  const optional = (
    value: string | null | undefined,
    field: string,
    format: (raw: string) => string,
  ): Pick<FooterMetric, 'value' | 'operation'> =>
    value === undefined || value === null
      ? { value: null, operation: pending(field) }
      : { value: format(value), operation: null };
  const usdl = (raw: string) => formatCompactUsd(raw, { raw: true, compact: true });
  return [
    { label: '24h volume', value: usdl(data.volumeUsdlRaw), operation: null, windowed: true },
    { label: 'Total market cap', ...optional(data.totalMarketCapUsdlRaw, 'totalMarketCapUsdlRaw', usdl) },
    { label: '24h trades', ...optional(data.trades, 'trades', formatCount), windowed: true },
    { label: '24h traders', value: formatCount(data.activeWallets), operation: null, windowed: true },
    { label: 'Coins launched', value: formatCount(data.pools), operation: null },
    { label: 'New today', ...optional(data.newPools, 'newPools', formatCount), windowed: true },
  ];
}

/**
 * Platform activity figures use the same labelled row while loading and ready,
 * or one quiet status line when unavailable.
 * A figure the envelope does not carry shows a faint em dash that says "not
 * served" to assistive tech, with the operation in a developer-only attribute
 * (the SourceNotice / rail convention).
 */
export default function PlatformMetricsFooter() {
  const operations = useOperations();
  const query = useQuery({
    queryKey: queryKeys.platformStats(),
    queryFn: ({ signal }) => fetchPlatformMetricsV2(operations, signal),
    staleTime: 30_000,
    ...marketRetryPolicy,
  });
  const cache = useQueryClient();
  const origin = useMarketClient().config.apiOrigin;
  useEffect(() => followPlatformCommits(origin, operations, data => {
    cache.setQueryData<PlatformMetricsV2>(queryKeys.platformStats(), current =>
      current && Date.parse(current.generatedAt) > Date.parse(data.generatedAt) ? current : data);
  }), [cache, operations, origin]);

  // A refetch whose transient retries ran out keeps the last-good figures.
  const data = query.data;
  let failure: ReactNode = null;
  if (query.error && !(data && isTransientError(query.error))) {
    const marker = toUnsupported(OPERATION, query.error);
    if (marker)
      failure = (
        <UnavailableState
          variant="inline"
          title="Platform activity"
          operation={marker.operation}
          status={marker.status} notServed={marker.notServed} error={marker.error}
          className="text-2xs"
        />
      );
    else
      failure = (
        <p role="status" className="truncate text-2xs text-text-faint">
          Couldn't load stats.{' '}
          <button
            type="button"
            onClick={() => {
              void query.refetch();
            }}
            className="font-bold text-text-muted hover:text-text focus-visible:-outline-offset-2 focus-visible:underline"
          >
            Try again
          </button>
        </p>
      );
  }

  if (!data && !query.isPending && !failure) return null;
  // While the canonical source is behind, the figures read as of the source block's chain time.
  const asOf = data && !query.isPending ? platformAsOf(data) : null;
  const asOfLabel = dataAsOfLabel(asOf);
  const items: FooterMetric[] = data
    ? platformFooterItems(data)
    : ['24h volume', 'Total market cap', '24h trades', '24h traders', 'Coins launched', 'New today'].map(
        (label) => ({ label, value: null, operation: null }),
      );
  return (
    <div className="grid min-w-0">
      <dl
        aria-label="Platform activity"
        aria-busy={query.isPending || undefined}
        aria-hidden={failure ? true : undefined}
        inert={failure ? true : undefined}
        className={`col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap${failure ? ' invisible' : ''}`}
      >
        {asOf !== null ? (
          <div data-as-of="" className="relative flex shrink-0 items-baseline gap-1 text-2xs">
            <dt className="text-text-faint">Data as of</dt>
            <dd className="min-h-[1lh] text-right tabular-nums text-text-muted">
              <time dateTime={asOf}>{dataAsOfTime(asOf)}</time>
            </dd>
          </div>
        ) : null}
        {items.map((item) => {
          const stale = asOf !== null && item.windowed === true;
          const detail = item.value === null ? technicalDetail(item.operation, null) : null;
          return (
            <div key={item.label} className="relative flex shrink-0 items-baseline gap-1 text-2xs">
              <dt className="text-text-faint">{item.label}</dt>
              {query.isPending ? (
                <dd className="min-h-[1lh] self-center text-right font-bold tabular-nums">
                  <span aria-hidden="true" className="invisible">
                    {item.label === '24h volume' || item.label === 'Total market cap'
                      ? formatCompactUsd('0', { raw: true, compact: true })
                      : formatCount('0')}
                  </span>
                  <span className="sr-only">Loading platform activity</span>
                </dd>
              ) : item.value === null ? (
                <dd
                  data-unavailable=""
                  title={detail ?? undefined}
                  data-operation={detail ?? undefined}
                  className="min-h-[1lh] text-right text-text-faint"
                >
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">not available yet</span>
                </dd>
              ) : (
                <dd
                  data-numeric
                  data-stale={stale ? '' : undefined}
                  title={stale ? asOfLabel ?? undefined : undefined}
                  className={
                    stale
                      ? 'min-h-[1lh] text-right tabular-nums text-text-faint'
                      : 'min-h-[1lh] text-right font-bold tabular-nums text-text-muted'
                  }
                >
                  {item.value}
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {failure ? <div className="col-start-1 row-start-1 min-w-0 self-start">{failure}</div> : null}
    </div>
  );
}

// The touch areas of neighbouring lines meet over the 8 px between them. They sit under every entry's text
// (the nav isolates them and lets touches through to them), so a touch on an entry's text reaches that entry.
const legalEntryClass =
  'inline-flex items-center align-middle transition-colors duration-fast hover:text-text pointer-events-auto after:-z-10 max-md:my-1 max-md:me-3 max-md:last:me-0';

const LEGAL_LINKS = [
  { label: 'Terms', href: '/docs/terms' },
  { label: 'Privacy', href: '/docs/privacy' },
  { label: 'Trademarks', href: '/docs/trademark-guidelines' },
  { label: 'DMCA', href: '/docs/dmca' },
  { label: 'Do not sell my data', href: '/docs/do-not-sell' },
];

/**
 * Copyright, legal links and activity figures share a canvas row; on narrow
 * screens each group wraps so no label is cut off. The legal entries wrap as
 * one compact block, 8 px between its lines: each keeps the height of its
 * text and takes a 44 px hit area that does not add to its line.
 * The footer sits at the viewport bottom on short pages. From md up its entries share one row lower
 * than their 44 px hit areas, so the row clips those areas at its own edges: an area hanging below
 * the row would make a page whose content fits the window scroll by the overhang.
 */
export function ShellFooter() {
  return (
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-canvas px-3 py-3 text-2xs text-text-faint sm:px-4 md:flex-nowrap md:overflow-y-clip lg:px-6">
      <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 whitespace-nowrap md:w-auto">
        <p suppressHydrationWarning className="shrink-0 whitespace-nowrap">
          © {new Date().getFullYear()} {COMPANY_NAME}
        </p>
        {/* Below md the entries run as one balanced block of text lines, 8 px apart (each entry's 4 px block margins);
            the space under the block keeps the last line's touch area clear of the figures below. */}
        <nav aria-label="Legal" className="pointer-events-none isolate min-w-0 text-balance max-md:mb-2 max-md:block max-md:whitespace-normal md:flex md:flex-wrap md:items-center md:gap-x-3 md:gap-y-1">
          {LEGAL_LINKS.map(({ label, href }) => (
            <Link
              prefetch={false}
              key={href}
              href={href}
              data-keeps-size
              className={`sl-hit-area ${legalEntryClass}`}
            >
              {label}
            </Link>
          ))}
          <CookiePreferencesButton className={legalEntryClass} />
        </nav>
      </div>
      <div className="min-h-[1lh] min-w-0 max-w-full md:ml-auto">
        <PlatformMetricsFooter />
      </div>
    </footer>
  );
}

export function PageWithFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="min-w-0 flex-1">{children}</div>
      <RegionBoundary region="footer" pathname={usePathname()}><ShellFooter /></RegionBoundary>
    </div>
  );
}
