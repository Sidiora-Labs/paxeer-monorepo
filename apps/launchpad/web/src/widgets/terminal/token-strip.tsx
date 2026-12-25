'use client';
import { displayCoinText } from '@/utils/coin-text';
import { surfaceSpacing, launchpadGeometry } from '@/app/presentation-tokens';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { V2ContractTypes } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { AtSign, Bell, Globe, Link as LinkIcon, MessageCircle, Send, Settings, Share2, Star } from 'lucide-react';
import { toast } from 'sonner';
import { AgeChip, Avatar, PercentPill, DropdownMenu, IconButton, Skeleton, StageBadge, StatTile, Tooltip, UnavailableState } from '@/ui/primitives';
import CopyAddress from '@/ui/shared/copy-address';
import { useMarketCapAllTimeHigh } from '@/widgets/coin/mc-ath-card';
import { usePoolActivity, type PoolActivityProjection } from '@/core/market/use-pool-activity';
import { tradePreviewStatsEnabled } from '@/page-modules/token/trade-preview';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import type { PoolStats, Token } from '@/core/market/pool-resolver';
import { formatSpotPrice, statsChange, statsSpotPrice } from '@/core/market/pool-stats-display';
import { useTokenMetadata } from '@/hooks/market/use-token-metadata';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { useWatchlist } from '@/hooks/ui/use-watchlist';
import { priceNumber } from '@/page-modules/token/market-presentation';
import { safeSocialUrl } from '@/widgets/trading/token-description';
import { stageFor } from '@/widgets/explore/use-explore-rows';
import { formatPrice, formatTokenAmount, formatCompactUsd } from '@/utils/format';
import { useTerminalLive } from './live-context';
import { terminalOpenPanelEvent, terminalResetColumnsEvent } from './status-bar/model';
import { PRODUCT_NAME } from '@/core/brand';
import type { TerminalCoinPreview } from './terminal-navigation';

export interface StripStat {
  key: 'ath' | 'price' | 'liquidity' | 'supply' | 'fees' | 'curve';
  label: string;
  /** Visible value; null renders "-". */
  value: string | null;
  /** Screen-reader unit spoken after the value. */
  unit?: string;
  /** Why the value is missing (or qualified); shown as a tooltip and spoken. */
  reason: string | null;
}

export interface StripStatInput {
  stats: PoolStats | null;
  token: Token | null;
  livePrice: number | null;
  ath?: string | null;
  fees?: string | null;
}

/** Maps the served pool reads onto the six strip tiles; anything the backend does not serve stays null with the reason. */
export function tokenStripStats({ stats, token, livePrice, ath = null, fees = null }: StripStatInput): StripStat[] {
  const spot = statsSpotPrice(stats);
  const price = spot.value !== null ? formatSpotPrice(spot.value) : livePrice !== null && Number.isFinite(livePrice) ? formatPrice(livePrice) : null;
  const priceReason = price !== null ? null : 'No price yet. A price shows up after the first trade.';

  const liquidity = stats ? formatCompactUsd(stats.realUsdlBalanceRaw, { raw: true, compact: true }) : null;
  const liquidityReason = stats ? null : 'Liquidity is not available for this coin yet';

  let supply: string | null = null;
  let supplyReason: string | null;
  if (!token) supplyReason = 'Coin details are not available yet';
  else if (token.totalSupplyRaw === null) supplyReason = 'Supply is not available yet';
  else if (token.decimalsQuality !== 'verified' || token.decimals === null) supplyReason = 'Supply is not available yet';
  else {
    supply = formatTokenAmount(token.totalSupplyRaw, token.decimals, { compact: true });
    supplyReason = token.supplyQuality === 'verified' ? null : 'Supply may not be final yet';
  }

  const total = BigInt(stats?.totalSupplyRaw ?? 0);
  const outside = BigInt(stats?.circulatingSupplyRaw ?? -1);
  const curve = stats?.circulationModel === 'supply_minus_pool_reserve_v1' && total > 0n && outside >= 0n && outside <= total
    ? (Number(outside * 10000n / total) / 100).toFixed(2) + '%' : null;

  return [
    { key: 'ath', label: 'All time high', value: ath, reason: ath ? 'Highest market cap' : 'All-time high is not available yet' },
    { key: 'price', label: 'Price', value: price, reason: priceReason },
    { key: 'liquidity', label: 'Liquidity', value: liquidity, reason: liquidityReason },
    { key: 'supply', label: 'Supply', value: supply, reason: supplyReason },
    { key: 'fees', label: 'Total fees paid', value: fees, reason: fees ? 'Lifetime fees in USDL and tokens' : 'Total fees paid is not available yet' },
    { key: 'curve', label: 'Circulating share', value: curve, reason: curve ? 'Share of total supply outside the bonding curve reserve' : 'Circulating share is not available yet' },
  ];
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

function StripTile({ stat }: { stat: StripStat }) {
  let value: ReactNode = stat.value;
  if (stat.value === null) {
    value = (
      <Tooltip content={stat.reason ?? 'Not available yet'} align="end">
        <span tabIndex={0} aria-label={`Not available yet. ${stat.reason ?? ''}`} className="cursor-help text-text-faint">-</span>
      </Tooltip>
    );
  } else if (stat.reason) {
    value = (
      <Tooltip content={stat.reason} align="end">
        <span tabIndex={0} className="cursor-help">{stat.value}{stat.unit ? <span className="sr-only"> {stat.unit}</span> : null}<span className="sr-only">. {stat.reason}</span></span>
      </Tooltip>
    );
  }
  return (
    <StatTile
      label={stat.label}
      value={value}
      unit={stat.value !== null && !stat.reason ? stat.unit : undefined}
      size="row"
      className={stat.key === 'price' ? 'min-w-16 max-lg:hidden [&>dd]:text-sm [&>dd]:tabular-nums' : 'min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums'}
    />
  );
}

/**
 * The symbol and name line of the header with its small icon buttons. On phones the buttons keep their
 * drawn size, so the line stays one text line, and the hit area gives each the 44 px touch target.
 */
export function StripTitleLine({ symbol, name, tokenAddress, starred, onToggleStar, onShare, onAlerts }: {
  symbol: string;
  name: string;
  tokenAddress: string;
  starred: boolean;
  onToggleStar: () => void;
  onShare: () => void;
  onAlerts: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <h2 title={symbol} className="min-w-0 truncate text-sm font-semibold text-text">{symbol}</h2>
      {name ? <span className="min-w-0 truncate text-xs text-text-muted" title={name}>{name}</span> : null}
      <CopyAddress address={tokenAddress} variant="icon" />
      <IconButton label={starred ? 'Remove from watchlist' : 'Add to watchlist'} pressed={starred} icon={<Star className={starred ? 'fill-current text-accent' : undefined} />} size="sm" data-keeps-size className="sl-hit-area size-6" onClick={onToggleStar} />
      <IconButton label="Share coin link" icon={<Share2 />} size="sm" data-keeps-size className="sl-hit-area size-6" onClick={onShare} />
      <IconButton label="Price alerts" icon={<Bell />} size="sm" data-keeps-size className="sl-hit-area size-6" onClick={onAlerts} />
    </div>
  );
}

/** Phone line under the title: price and 24h change. The first picture and the loaded header share it, so the chart below stays in place. */
function PhonePriceLine({ price, change }: { price: ReactNode; change: ReactNode }) {
  return (
    <div className="-mt-1 flex min-h-7 w-full flex-wrap items-center gap-2 bg-surface-1 px-3 py-1 text-sm tabular-nums lg:hidden">
      <strong>{price}</strong>
      <span className="text-xs text-text-muted">24h</span>
      {change}
    </div>
  );
}

function PreviewTokenStrip({ poolAddress, preview, now }: { poolAddress: string; preview: TerminalCoinPreview; now: number }) {
  const watchlist = useWatchlist();
  const symbol = displayCoinText(preview.symbol, preview.tokenAddress ?? poolAddress);
  const name = displayCoinText(preview.name, preview.tokenAddress ?? poolAddress);
  return (
    <header aria-label={`${symbol} summary`} aria-busy="true" className="max-lg:contents flex min-h-13 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-none bg-surface-1 px-3 py-1">
      <div className="flex min-w-0 flex-1 items-center gap-2.5 max-lg:bg-surface-1 max-lg:px-3 max-lg:pt-1 lg:basis-64">
        <Avatar src={preview.image} name={symbol} size="lg" shape="square" decorative className="size-11" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <StripTitleLine
            symbol={symbol}
            name={name}
            tokenAddress={preview.tokenAddress ?? poolAddress}
            starred={watchlist.check(poolAddress)}
            onToggleStar={() => watchlist.toggle(poolAddress)}
            onShare={() => { void shareCurrentPage(`${symbol} on ${PRODUCT_NAME}`); }}
            onAlerts={() => window.dispatchEvent(new CustomEvent(terminalOpenPanelEvent, { detail: 'alerts' }))}
          />
          <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-2">
            {preview.createdAtMs ? <AgeChip iso={preview.createdAtMs} now={now} className="text-text-muted" /> : <Skeleton variant="text" width={surfaceSpacing(8)} />}
          </div>
        </div>
      </div>
      <PhonePriceLine
        price={preview.priceRaw ? formatSpotPrice(preview.priceRaw) : <Skeleton variant="text" width={surfaceSpacing(16)} />}
        change={typeof preview.change24h === 'number' ? <PercentPill value={preview.change24h} decimals={2} /> : <Skeleton variant="text" width={surfaceSpacing(12)} />}
      />
      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 max-lg:order-last max-lg:bg-surface-1 max-lg:p-3">
        <StatTile label="All time high" value={null} loading size="row" className="min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums" />
        <StatTile label="Price" value={preview.priceRaw !== undefined && preview.priceRaw !== null ? formatSpotPrice(preview.priceRaw) : null} loading={preview.priceRaw === undefined || preview.priceRaw === null} size="row" className="min-w-16 max-lg:hidden [&>dd]:text-sm [&>dd]:tabular-nums" />
        <StatTile label="Liquidity" value={preview.liquidityRaw !== undefined && preview.liquidityRaw !== null ? formatCompactUsd(preview.liquidityRaw, { raw: true, compact: true }) : null} loading={preview.liquidityRaw === undefined || preview.liquidityRaw === null} size="row" className="min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums" />
        <StatTile label="Supply" value={null} loading size="row" className="min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums" />
        <StatTile label="Total fees paid" value={null} loading size="row" className="min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums" />
        <StatTile label="Circulating share" value={null} loading size="row" className="min-w-16 [&>dd]:text-sm [&>dd]:tabular-nums" />
      </dl>
    </header>
  );
}

/** Terminal coin identity strip: avatar, symbol, actions, socials and six pool stat tiles. */
export default function TerminalTokenStrip({ poolAddress, preview }: { poolAddress: string; preview?: TerminalCoinPreview | null }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const data = snapshot.data ?? null;
  const live = useTerminalLive(poolAddress);
  const current = live.state.stats ?? data?.stats ?? null;
  const { athLabel } = useMarketCapAllTimeHigh(poolAddress, current, true);
  const activityProjection: PoolActivityProjection = {
    servedStats: live.session.getStatsBase() ?? data?.stats ?? null,
    previews: tradePreviewStatsEnabled() ? live.allPreviews : [],
    overlays: live.session.getProjectionOverlays(),
  };
  const { data: activity } = usePoolActivity(current, activityProjection);
  const initialPrice = useQueryClient().getQueryData<V2ContractTypes['Price'] | null>(queryKeys.poolPriceSnapshot(poolAddress));
  const watchlist = useWatchlist();
  const image = useTokenMetadata(data?.pool.tokenAddress ?? null);

  if (snapshot.isPending && preview) return <PreviewTokenStrip poolAddress={poolAddress} preview={preview} now={live.now} />;

  if (snapshot.isPending) {
    return (
      <header aria-busy="true" className="flex min-h-13 items-center gap-3 rounded-none bg-surface-1 px-3 py-1">
        <Skeleton variant="block" width={surfaceSpacing(11)} height={surfaceSpacing(11)} label="coin image" />
        <div className="flex flex-1 flex-col gap-1"><Skeleton variant="text" width={surfaceSpacing(35)} /><Skeleton variant="text" width={surfaceSpacing(50)} /></div>
      </header>
    );
  }
  if (snapshot.isError || !data) {
    const status = (snapshot.error as { status?: unknown } | null)?.status;
    return (
      <header className="rounded-none bg-surface-1 p-2">
        <UnavailableState variant="inline" title="This coin" operation="IF_POOL_DETAIL · IF_SEARCH" status={typeof status === 'number' ? status : null} onRetry={() => { void snapshot.refetch(); }} />
      </header>
    );
  }

  const symbol = displayCoinText(data.metadata?.displaySymbol ?? data.token?.symbol, data.pool.tokenAddress);
  const name = displayCoinText(data.metadata?.displayName ?? data.token?.name, data.pool.tokenAddress);
  const pool = data.pool.poolAddress;
  const starred = watchlist.check(pool);
  const createdMs = data.createdAt ? Date.parse(data.createdAt) : NaN;
  const stage = stageFor(Number.isFinite(createdMs) ? live.now - createdMs : null);
  const socials = (data.metadata?.socialLinks ?? []).map(link => ({ ...link, href: socialHref(link.url) })).filter(link => link.href !== null);
  const change = statsChange(current, '24h');
  const fees = activity && data.token?.decimalsQuality === 'verified' && data.token.decimals !== null
    ? formatCompactUsd(activity.usdlFeesRaw, { raw: true, compact: true }) +
      (activity.tokenFeesRaw === '0' ? '' : ' + ' + formatTokenAmount(activity.tokenFeesRaw, data.token.decimals) + ' ' + symbol)
    : null;
  const stats = tokenStripStats({ stats: current, ath: athLabel, fees, token: data.token, livePrice: priceNumber(live.state.price ?? initialPrice ?? null) });

  return (
    <header aria-label={`${symbol} summary`} className="max-lg:contents flex min-h-13 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-none bg-surface-1 px-3 py-1">
      <div className="flex min-w-0 flex-1 items-center gap-2.5 max-lg:bg-surface-1 max-lg:px-3 max-lg:pt-1 lg:basis-64">
        <Avatar src={image.data?.images?.logo ?? null} name={symbol} size="lg" shape="square" decorative className="size-11" badge={stage ? <StageBadge stage={stage} size={launchpadGeometry.smallBadge} surface={1} /> : undefined} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <StripTitleLine
            symbol={symbol}
            name={name}
            tokenAddress={data.pool.tokenAddress}
            starred={starred}
            onToggleStar={() => watchlist.toggle(pool)}
            onShare={() => { void shareCurrentPage(`${symbol} on ${PRODUCT_NAME}`); }}
            onAlerts={() => window.dispatchEvent(new CustomEvent(terminalOpenPanelEvent, { detail: 'alerts' }))}
          />
          <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-2">
            <AgeChip iso={data.createdAt} now={live.now} className="text-text-muted" />
            {socials.length ? (
              <ul aria-label="Links" className="flex items-center gap-0.5">
                {socials.map(link => {
                  const Icon = socialIcon(link.label, link.url);
                  return (
                    <li key={link.url}>
                      <a href={link.href as string} target="_blank" rel="noopener noreferrer" aria-label={link.label} className="inline-flex size-5 items-center justify-center rounded-xs text-text-faint transition-colors hover:bg-surface-hover hover:text-text">
                        <Icon aria-hidden="true" className="size-3.5" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
      <PhonePriceLine
        price={stats.find(stat => stat.key === 'price')?.value ?? '-'}
        change={change.value !== null ? <PercentPill value={change.value} decimals={2} /> : <span title={change.reason ?? undefined}>-</span>}
      />
      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 max-lg:order-last max-lg:bg-surface-1 max-lg:p-3">
        {stats.map(stat => <StripTile key={stat.key} stat={stat} />)}
      </dl>
      <DropdownMenu
        label="Terminal settings"
        className="max-lg:hidden"
        triggerClassName="border border-transparent bg-transparent text-text-muted"
        size="sm"
        align="end"
        trigger={<Settings aria-hidden="true" className="size-icon-sm" />}
        items={[{ id: 'reset-layout', label: 'Reset layout', onSelect: () => window.dispatchEvent(new CustomEvent(terminalResetColumnsEvent)) }]}
      />
    </header>
  );
}
