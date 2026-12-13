'use client';
import { CoinPreview } from './coin-preview';
import { type CoinSeed, newerStats } from '@/core/market/coin-navigation';
import { displayCoinText } from '@/utils/coin-text';
import './coin-market.css';
import { surfaceSpacing } from '@/app/presentation-tokens';
import { useState, type ReactNode } from 'react';
import { useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { ArrowLeftRight, AtSign, Coins, Copy, Globe, Link as LinkIcon, MessageCircle, Send, Share2, Star } from 'lucide-react';
import { toast } from 'sonner';
import { AgeChip, Avatar, DropdownMenu, IconButton, ShortAddress, Skeleton, UnavailableState } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import type { PoolStats } from '@/core/market/pool-resolver';
import { formatShare, formatSpotPrice, statsChange, statsCirculatingMarketCap, statsMarketCap, statsShare, statsSpotPrice, type StatValue } from '@/core/market/pool-stats-display';
import { StatChange, StatDash } from '@/ui/shared/stat-value';
import { useTokenMetadata } from '@/hooks/market/use-token-metadata';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { useWatchlist } from '@/hooks/ui/use-watchlist';
import { ReportMenu } from '@/widgets/social/report-menu';
import { safeSocialUrl } from '@/widgets/trading/token-description';
import { formatCount, formatPrice, formatTokenAmount, shortAddress, formatCompactUsd } from '@/utils/format';
import { dataAsOfLabel, dataAsOfTime } from '@/core/market/platform-metrics';
import { useMarketCapAllTimeHigh } from './mc-ath-card';
import { PRODUCT_NAME } from '@/core/brand';

type Headline = 'mcap' | 'price';

export function tokenHeaderPrice(stats: PoolStats | null, livePrice: number | null): StatValue<string> {
  const spot = statsSpotPrice(stats);
  if (spot.value !== null) return { value: formatSpotPrice(spot.value), reason: spot.reason };
  if (livePrice !== null && Number.isFinite(livePrice)) return { value: formatPrice(livePrice), reason: null };
  return { value: null, reason: spot.reason };
}

function socialIcon(label: string, url: string) {
  const key = `${label} ${url}`.toLowerCase();
  if (/x\.com|twitter/.test(key)) return AtSign;
  if (/t\.me|telegram/.test(key)) return Send;
  if (/discord/.test(key)) return MessageCircle;
  if (/web|site|home/.test(key)) return Globe;
  return LinkIcon;
}

function socialHref(url: string): string | null {
  return safeExternalDestination(url) ?? safeSocialUrl(url);
}

async function shareCurrentPage(title: string) {
  const url = window.location.href;
  try {
    if (typeof navigator.share === 'function') { await navigator.share({ title, url }); return; }
    await navigator.clipboard.writeText(url);
    toast.success('Link copied');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    toast.error("Couldn't share this link, try again");
  }
}

export interface TokenHeaderProps {
  seed?: CoinSeed;
  poolAddress: string;
  /** Latest stats from the page's single live market session; the snapshot row is the fallback. */
  liveStats: PoolStats | null;
  /** Live quote price in USDL per token, already reduced to a number. */
  livePrice: number | null;
  now: number;
  /** Compact status chip (market freshness) shown beside the value; never a page-wide banner. */
  notice?: ReactNode;
  noTradesYet?: boolean;
}

/**
 * One row from lg up: identity at the left, the figures pushed to the right edge; stacked below lg. When the card
 * is too narrow for both (the callouts column takes its share at xl), the figures wrap under the identity whole.
 */
const headerClass = 'coin-header flex min-w-0 flex-col gap-3 p-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-6';

function explorerHref(address: string): string | null {
  return safeExternalDestination(`https://paxscan.paxeer.app/address/${address}`);
}

/** `asOf`: a windowed figure from a stale source, which reads as of the source time instead of as a current value. */
export interface HeaderFigure { id: string; label: string; value: string; title?: string; asOf?: string | null }

/** Label over value: a 12 px muted label and a semibold tabular value. Only served figures are passed, never an empty pair. */
function HeaderStat({ id, label, value, title, asOf = null }: HeaderFigure) {
  const stale = asOf !== null;
  return (
    <div data-figure={id} className="flex min-w-0 flex-col">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd data-numeric data-stale={stale ? '' : undefined} title={stale ? dataAsOfLabel(asOf) ?? title : title} className={`sm:truncate max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] text-base tabular-nums ${stale ? 'font-normal text-text-faint' : 'font-semibold text-text'}`}>{value}</dd>
    </div>
  );
}

/** True while figures sit past the scroller's right edge: drives the edge fade, as on the explore table. */
function useMoreToTheRight() {
  const { ref, end } = useScrollEdges<HTMLDivElement>();
  return { ref, more: end };
}

/**
 * The figures: the headline valuation first (market cap, or price when toggled) in 20 px bold with its 24h change
 * as coloured text, then label-over-value pairs sharing three columns on phones.
 */
function ValuationCluster({ headline, onToggle, value, reason, secondary, change, figures, notice, asOf = null }: { headline: Headline; onToggle: () => void; value: string | null; reason: string | null; secondary?: string | null; change: StatValue<number> | null; figures: HeaderFigure[]; notice?: ReactNode; asOf?: string | null }) {
  const asOfLabel = dataAsOfLabel(asOf);
  const label = headline === 'mcap' ? 'Market cap' : 'Price';
  const scroller = useMoreToTheRight();
  return (
    <div className="relative min-w-0 lg:max-w-full lg:shrink-0">
      <div ref={scroller.ref} data-coin-header-row="value" className="coin-header-values max-sm:grid max-sm:grid-cols-3 max-sm:gap-3 max-sm:[&>div:not([data-figure])]:col-span-full scrollbar-none relative flex min-w-0 items-end gap-6 overflow-x-auto overflow-y-hidden whitespace-nowrap lg:max-w-full lg:shrink-0">
        <div data-figure="market-cap" className="coin-header-headline max-sm:col-span-2 max-sm:flex-wrap max-sm:gap-y-0 flex shrink-0 items-end gap-2">
          <button
            type="button"
            onClick={onToggle}
            aria-label={`${label} ${value ?? `not available yet${reason ? `: ${reason}` : ''}`}. Switch to ${headline === 'mcap' ? 'price' : 'market cap'}`}
            title={value === null ? reason ?? undefined : secondary ?? undefined}
            className="-mx-1 flex shrink-0 flex-col items-start rounded-sm px-1 text-left transition-colors hover:bg-surface-hover"
          >
            <span className="flex items-center gap-1 text-xs text-text-muted">{label}<ArrowLeftRight aria-hidden="true" className="size-3" /></span>
            <span data-numeric data-headline={headline} className={`text-lg font-bold tabular-nums ${value ? 'text-text' : 'text-text-faint'}`}>{value ?? '—'}</span>
          </button>
          {change ? <span data-change="24h" title={asOfLabel ?? undefined} className="pb-0.5"><StatChange change={change} variant="text" arrow size="sm" align="start" decimals={2} /></span> : null}
        </div>
        {figures.length ? <dl className="max-sm:contents flex shrink-0 items-end gap-6">{figures.map(figure => <HeaderStat key={figure.id} {...figure} />)}</dl> : null}
        {asOf !== null ? (
          <span data-as-of="" className="max-sm:col-span-full max-sm:justify-self-start inline-flex min-h-7 shrink-0 items-center gap-1 self-center rounded-pill bg-surface-2 px-2 text-xs text-text-faint">
            Data as of <time dateTime={asOf}>{dataAsOfTime(asOf)}</time>
          </span>
        ) : null}
        {notice}
      </div>
      {/* Edge cue: more figures past the right edge fade out; it goes once the last figure is in view. */}
      <div aria-hidden="true" data-scroll-cue="" hidden={!scroller.more} className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-surface-1 to-transparent" />
    </div>
  );
}

export default function TokenHeader({ poolAddress, seed, liveStats, livePrice, now, notice, noTradesYet = false }: TokenHeaderProps) {
  const snapshot = usePoolSnapshot(poolAddress);
  const watchlist = useWatchlist();
  const [headline, setHeadline] = useState<Headline>('mcap');
  const data = snapshot.data ?? null;
  const token = data?.token ?? null;
  const stats = seed
    ? newerStats(newerStats(seed.stats ?? null, data?.stats), liveStats)
    : liveStats ?? data?.stats ?? null;
  const image = useTokenMetadata(data?.pool.tokenAddress ?? null);
  const logo = image.data?.images?.logo ?? seed?.image ?? null;
  const allTimeHigh = useMarketCapAllTimeHigh(poolAddress, liveStats, true);

  // The headline uses total supply; the circulating valuation is available on hover.
  // A partial answer can advance one field while omitting another.
  const capRead = statsMarketCap(stats);
  const mcapStat = capRead.value === null && seed?.stats ? statsMarketCap(seed.stats) : capRead;
  const circulating = statsCirculatingMarketCap(stats).value;
  const mcap = mcapStat.value === null ? null : formatCompactUsd(mcapStat.value, { raw: true, compact: true });
  const priceRead = tokenHeaderPrice(stats, livePrice);
  const price = priceRead.value === null && seed?.stats ? tokenHeaderPrice(seed.stats, null) : priceRead;
  const changeRead = stats ? statsChange(stats, '24h') : null;
  const change24h = changeRead?.value == null && seed?.stats ? statsChange(seed.stats, '24h') : changeRead;
  const volume24h = stats ? formatCompactUsd(stats.volume24hRaw, { raw: true, compact: true }) : null;
  const holders = stats?.holderCount !== null && stats?.holderCount !== undefined ? formatCount(stats.holderCount) : null;
  const devShare = stats ? statsShare(stats, 'creator') : null;
  // While the canonical source is behind, the 24h figures read as of the chain time the stats stand at.
  const asOfSource = data?.quality === 'stale' ? stats?.watermark.observedAt ?? data.watermark?.observedAt ?? null : null;
  const asOf = dataAsOfTime(asOfSource) !== null ? asOfSource : null;
  const supply = token?.supplyQuality === 'verified' && token.decimalsQuality === 'verified' && token.decimals !== null && token.totalSupplyRaw ? formatTokenAmount(token.totalSupplyRaw, token.decimals) : null;
  const volumeFigure: HeaderFigure | null = volume24h !== null ? { id: 'volume-24h', label: 'Volume 24h', value: volume24h, asOf } : null;
  // Label-over-value pairs for the figures this page serves; a figure with no value is left out, never an empty pair.
  const figures: HeaderFigure[] = [
    headline === 'mcap'
      ? (price.value !== null ? { id: 'price', label: 'Price', value: price.value } : null)
      : (mcap !== null ? { id: 'market-cap-pair', label: 'Market cap', value: mcap } : null),
    volumeFigure,
    holders !== null ? { id: 'holders', label: 'Holders', value: holders } : null,
    allTimeHigh.athLabel !== null ? { id: 'all-time-high', label: 'All-time high', value: allTimeHigh.athLabel, title: 'All-time high market cap' } : null,
    supply !== null ? { id: 'supply', label: 'Supply', value: supply } : null,
  ].filter((figure): figure is HeaderFigure => figure !== null);
  const headlineValue = headline === 'mcap' ? mcap : price.value;
  const headlineReason = headline === 'mcap' ? mcapStat.reason : price.reason;

  if (!data && seed) return <CoinPreview seed={{ ...seed, stats }} />;
  if (snapshot.isPending && !stats) {
    return (
      <header data-coin-header="loading" aria-busy="true" className="grid min-h-18 gap-3 p-3">
        <Skeleton variant="block" width={surfaceSpacing(16)} height={surfaceSpacing(16)} label="coin image" />
        <div className="flex min-w-0 flex-1 flex-col gap-2 [&>*]:max-w-full"><Skeleton variant="text" width={surfaceSpacing(40)} /><Skeleton variant="text" width={surfaceSpacing(60)} /></div>
      </header>
    );
  }
  if (!data) {
    // The snapshot failed but the URL already names the pool: keep the header frame (identity row,
    // address menu, watch/share, valuation row) and show any verified live figures.
    const status = (snapshot.error as { status?: unknown } | null)?.status;
    const starredByUrl = watchlist.check(poolAddress);
    return (
      <header data-coin-header="degraded" aria-label="Coin header" className={headerClass}>
        <div data-coin-header-row="identity" className="coin-header-identity flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="flex size-avatar-lg shrink-0 items-center justify-center rounded-md bg-surface-3 text-text-faint"><Coins className="size-6" /></span>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-text" title={poolAddress}><span className="sr-only">Coin </span>{shortAddress(poolAddress)}</h1>
          <span className="hidden md:inline-flex"><ShortAddress address={poolAddress} explorerHref={explorerHref(poolAddress)} onCopied={() => toast.success('Address copied')} /></span>
          <IconButton label={starredByUrl ? 'Remove from watchlist' : 'Add to watchlist'} pressed={starredByUrl} icon={<Star className={starredByUrl ? 'fill-current text-accent' : undefined} />} size="sm" onClick={() => watchlist.toggle(poolAddress)} />
          <IconButton label="Share coin link" icon={<Share2 />} size="sm" onClick={() => { void shareCurrentPage(`Coin on ${PRODUCT_NAME}`); }} />
          <DropdownMenu label="Coin address" size="sm" items={[
            { id: 'address', label: 'View pool address', href: explorerHref(poolAddress) ?? undefined },
            { id: 'share', label: 'Share coin link', icon: <Share2 />, onSelect: () => { void shareCurrentPage(`Coin on ${PRODUCT_NAME}`); } },
          ]} />
        </div>
        <ValuationCluster headline={headline} onToggle={() => setHeadline(current => (current === 'mcap' ? 'price' : 'mcap'))} value={headlineValue} reason={headlineReason} change={noTradesYet ? null : change24h} figures={figures} asOf={asOf} notice={<div className="flex shrink-0 items-center gap-2">{notice}<UnavailableState variant="chip" wrap title="This coin" plural="auto" operation="IF_POOL_DETAIL" status={typeof status === 'number' ? status : null} onRetry={() => { void snapshot.refetch(); }} /></div>} />
      </header>
    );
  }

  const symbol = displayCoinText(data.metadata?.displaySymbol ?? token?.symbol ?? seed?.symbol, data.pool.tokenAddress);
  const name = displayCoinText(data.metadata?.displayName ?? token?.name ?? seed?.name, data.pool.tokenAddress);
  const pool = data.pool.poolAddress;
  const starred = watchlist.check(pool);
  const socials = (data.metadata?.socialLinks ?? []).map(link => ({ ...link, href: socialHref(link.url) })).filter(link => link.href !== null);
  return (
    <header data-coin-header="ready" aria-label={`${symbol} header`} className={headerClass}>
      <div data-coin-header-row="identity" className="coin-header-identity flex min-w-0 items-center gap-3 lg:max-w-full lg:shrink-0">
        <Avatar src={logo} name={symbol} size="lg" shape="square" decorative />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div data-coin-header-title className="flex min-w-0 items-center gap-1">
            <h1 title={name} className="min-w-0 truncate text-md font-semibold text-text">{name}</h1>
            <span data-coin-header-actions className="coin-header-actions inline-flex shrink-0 items-center gap-1">
              <IconButton label={starred ? 'Remove from watchlist' : 'Add to watchlist'} pressed={starred} icon={<Star className={starred ? 'fill-current text-accent' : undefined} />} size="sm" onClick={() => watchlist.toggle(pool)} />
              <IconButton label="Share coin link" icon={<Share2 />} size="sm" onClick={() => { void shareCurrentPage(`${symbol} on ${PRODUCT_NAME}`); }} />
              <ReportMenu subject={{ targetType: 'token', targetId: data.pool.tokenAddress, label: symbol }} size="sm" items={[
                { id: 'share', label: 'Share coin link', icon: <Share2 />, onSelect: () => { void shareCurrentPage(`${symbol} on ${PRODUCT_NAME}`); } },
                { id: 'copy-address', label: 'Copy coin address', icon: <Copy />, onSelect: () => { void navigator.clipboard.writeText(data.pool.tokenAddress).then(() => toast.success('Address copied')).catch(() => toast.error("Couldn't copy address, try again")); } },
                ...(explorerHref(data.pool.tokenAddress) ? [{ id: 'explorer', label: 'View coin address', icon: <LinkIcon />, href: explorerHref(data.pool.tokenAddress)! }] : []),
                ...socials.map(link => { const Icon = socialIcon(link.label, link.url); return { id: link.url, label: link.label, icon: <Icon />, href: link.href! }; }),
              ]} />
            </span>
          </div>
          <div data-coin-header-line className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap text-sm text-text-muted">
            <span className="shrink-0 truncate" title={symbol}>{symbol}</span>
            <ShortAddress address={data.pool.tokenAddress} explorerHref={explorerHref(data.pool.tokenAddress)} onCopied={() => toast.success('Address copied')} className="coin-header-address shrink-0 flex-nowrap" />
            {data.createdAt ? <span className="inline-flex shrink-0"><AgeChip iso={data.createdAt} now={now} /></span> : null}
            {devShare ? <span data-dev-share className="inline-flex shrink-0 items-center gap-1 rounded-xs bg-surface-2 px-1.5 text-xs tabular-nums">Creator {devShare.value !== null ? formatShare(devShare.value) : <StatDash reason={devShare.reason ?? 'Not available yet'} subject="Creator share" align="start" />}</span> : null}
          </div>
        </div>
      </div>
      <ValuationCluster headline={headline} onToggle={() => setHeadline(current => (current === 'mcap' ? 'price' : 'mcap'))} value={headlineValue} reason={headlineReason} secondary={headline === 'mcap' && circulating ? `Circulating market cap ${formatCompactUsd(circulating, { raw: true, compact: true })}` : null} change={noTradesYet ? null : change24h} figures={figures} notice={notice} asOf={asOf} />
    </header>
  );
}
