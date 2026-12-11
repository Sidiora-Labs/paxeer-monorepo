'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleQuestionMark, CircleX } from 'lucide-react';
import { KeyValueRow, PairedBar, PairedBarPlaceholder, SegmentedControl, Skeleton, TabStrip, Tooltip, UnavailableState } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import type { PoolStats } from '@/core/market/pool-resolver';
import { useCandles, type Candle, type CandleInterval } from '@/core/market/use-candles';
import { countNumber } from '@/core/market/market-units';
import { formatShare, statsChange, statsShare, type StatValue } from '@/core/market/pool-stats-display';
import { StatChange } from '@/ui/shared/stat-value';
import { riskFactorLabel } from './risk-factor-labels';
import { loadable, toUnsupported, unsupported } from '@/core/market/unsupported';
import { queryKeys } from '@/core/query-keys';
import { statsApiOrigin, statsApiUrl } from '@/core/sdk-config';
import { priceNumber } from '@/page-modules/token/market-presentation';
import { formatCount, relativeAge, formatCompactUsd } from '@/utils/format';
import { userFacingMessage } from '@/core/user-facing-error';

type Window = '5m' | '1h' | '24h';
type Tab = 'stats' | 'audit';

const windows: Record<Window, { interval: CandleInterval; ms: number; limit: number }> = {
  '5m': { interval: '1m', ms: 5 * 60_000, limit: 10 },
  '1h': { interval: '5m', ms: 60 * 60_000, limit: 20 },
  '24h': { interval: '1h', ms: 24 * 60 * 60_000, limit: 40 },
};
const windowOptions = (Object.keys(windows) as Window[]).map(value => ({ value, label: value }));

/** Minute-aligned clock so candle query bounds stay stable between renders. */
function useMinuteClock(): number {
  const [minute, setMinute] = useState(() => Math.ceil(Date.now() / 60_000) * 60_000);
  useEffect(() => {
    const tick = () => setMinute(Math.ceil(Date.now() / 60_000) * 60_000);
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return minute;
}

interface Aggregate { buyVolume: bigint; sellVolume: bigint; volume: bigint; trades: bigint; priceChangePct: number | null }

function aggregate(candles: readonly Candle[]): Aggregate {
  let buyVolume = 0n, sellVolume = 0n, volume = 0n, trades = 0n;
  for (const candle of candles) {
    buyVolume += BigInt(candle.buyVolumeUsdlRaw);
    sellVolume += BigInt(candle.sellVolumeUsdlRaw);
    volume += BigInt(candle.volumeUsdlRaw);
    trades += BigInt(candle.trades);
  }
  const ordered = [...candles].sort((a, b) => a.start.localeCompare(b.start));
  const first = ordered[0], last = ordered[ordered.length - 1];
  const open = first ? priceNumber(first.open) : null, close = last ? priceNumber(last.close) : null;
  const priceChangePct = open && close !== null && open > 0 ? ((close - open) / open) * 100 : null;
  return { buyVolume, sellVolume, volume, trades, priceChangePct };
}

function usdlUnits(raw: bigint): number { return Number(raw) / 1e6; }
function formatUnits(n: number): string { return formatCompactUsd(BigInt(Math.round(n * 1e6)), { raw: true, compact: true, trimFraction: true }); }

/* ------------------------------------------------------------- audit */

interface RiskBreakdown { riskRating: number; riskLevel: 'low' | 'medium' | 'high'; riskFactors: string[]; details: { holderCount: number | null; top10ConcentrationPct: number | null; creatorHoldingsPct: number | null; hasCreatorSold: boolean | null; isNew: boolean | null; ageSeconds: number | null } }

class RiskRequestError extends Error {
  constructor(readonly status: number) { super(`GET /stats/{p}/risk answered ${status}`); }
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function parseRisk(value: unknown): RiskBreakdown {
  if (!value || typeof value !== 'object') throw new TypeError('Risk breakdown is not an object');
  const row = value as Record<string, unknown>;
  const details = (row.details && typeof row.details === 'object' ? row.details : {}) as Record<string, unknown>;
  const rating = numberOrNull(row.riskRating);
  if (rating === null || !['low', 'medium', 'high'].includes(String(row.riskLevel))) throw new TypeError('Risk breakdown shape disagreement');
  const factors = Array.isArray(row.riskFactors) ? row.riskFactors.filter((item): item is string => typeof item === 'string') : [];
  return {
    riskRating: rating,
    riskLevel: row.riskLevel as RiskBreakdown['riskLevel'],
    riskFactors: factors,
    details: {
      holderCount: numberOrNull(details.holderCount),
      top10ConcentrationPct: numberOrNull(details.top10ConcentrationPct),
      creatorHoldingsPct: numberOrNull(details.creatorHoldingsPct),
      hasCreatorSold: typeof details.hasCreatorSold === 'boolean' ? details.hasCreatorSold : null,
      isNew: typeof details.isNew === 'boolean' ? details.isNew : null,
      ageSeconds: numberOrNull(details.ageSeconds),
    },
  };
}

// GET /stats/{p}/risk is served by core/stats-workers only (pool_analytics.go);
// core/api has no such route, so without a stats host the request is not made.
async function fetchRisk(pool: string, signal: AbortSignal): Promise<RiskBreakdown> {
  const url = statsApiUrl(`/stats/${pool}/risk`);
  if (!url) throw new Error('No stats host is configured');
  const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
  if (!response.ok) throw new RiskRequestError(response.status);
  return parseRisk(await response.json());
}

/** Holder facts the v2 statistics serve, for when the risk breakdown route is not; a share with no value carries its reason. */
interface ServedAudit { holderCount: number | null; top10Share: StatValue<number>; creatorShare: StatValue<number>; ageSeconds: number | null }

function auditFromStats(stats: PoolStats | null, createdAt: string | null, now: number): ServedAudit {
  const created = createdAt ? Date.parse(createdAt) : NaN;
  return {
    holderCount: countNumber(stats?.holderCount),
    top10Share: statsShare(stats, 'top10'),
    creatorShare: statsShare(stats, 'creator'),
    ageSeconds: Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / 1000)) : null,
  };
}

type Verdict = 'pass' | 'fail' | 'unknown';

function CheckIcon({ verdict }: { verdict: Verdict }) {
  if (verdict === 'pass') return <CircleCheck aria-hidden="true" className="size-icon-sm text-accent" />;
  if (verdict === 'fail') return <CircleX aria-hidden="true" className="size-icon-sm text-danger" />;
  return <CircleQuestionMark aria-hidden="true" className="size-icon-sm text-text-faint" />;
}

function CheckRow({ label, verdict, value }: { label: string; verdict: Verdict; value: ReactNode }) {
  const spoken = verdict === 'pass' ? 'pass' : verdict === 'fail' ? 'flagged' : 'unknown';
  return (
    <KeyValueRow
      label={label}
      value={value === null ? null : <span className="inline-flex items-center gap-1.5"><CheckIcon verdict={verdict} /><span className="sr-only">{spoken}: </span>{value}</span>}
    />
  );
}

/** A figure no source states: the words, with the reason on hover and for screen readers. */
function NotProvided({ subject, reason }: { subject: string; reason: string | null }) {
  return (
    <Tooltip content={reason ?? 'Not provided'} align="end" className="relative z-10">
      <span tabIndex={0} data-unavailable="" aria-label={`${subject}: not provided${reason ? `. ${reason}` : ''}`} className="text-xs font-normal text-text-faint">Not provided</span>
    </Tooltip>
  );
}

/** The risk payload's share when it states one, else the holders-tab share from the pool statistics. */
function shareFigure(fromRisk: number | null, served: StatValue<number>): StatValue<number> {
  return fromRisk !== null ? { value: fromRisk, reason: null } : served;
}

/**
 * Holder count row. The holders tab counts every positive balance in the v2 statistics, the bonding curve
 * included; the risk route counts its legacy swap-sender ledger, which only holds wallets that bought through
 * the curve. The row leads with the holders-tab count and says what the risk score counted when the two differ.
 */
function HolderCountRow({ served, fromRisk }: { served: number | null; fromRisk: number | null }) {
  const count = served ?? fromRisk;
  if (count === null) return <KeyValueRow label="Holders" value={<span className="inline-flex items-center gap-1.5"><CheckIcon verdict="unknown" /><NotProvided subject="Holders" reason="The holder count was not provided" /></span>} />;
  const differs = served !== null && fromRisk !== null && served !== fromRisk;
  return (
    <CheckRow
      label="Holders"
      verdict={count >= 10 ? 'pass' : 'fail'}
      value={<><span data-holder-count>{formatCount(count)}</span>{differs ? <span className="text-xs font-normal text-text-faint"> · Risk score counted {formatCount(fromRisk)} {fromRisk === 1 ? 'wallet' : 'wallets'} that bought through the curve</span> : null}</>}
    />
  );
}

function AuditRows({ risk, stats, now }: { risk: RiskBreakdown; stats: PoolStats | null; now: number }) {
  const { details } = risk;
  const levelVerdict: Verdict = risk.riskLevel === 'low' ? 'pass' : 'fail';
  const age = details.ageSeconds === null ? null : relativeAge(now - details.ageSeconds * 1000, now);
  return (
    <dl aria-label="Audit checks" className="flex flex-col gap-2 rounded-sm bg-surface-2 px-3 py-1">
      <CheckRow label="Risk rating" verdict={levelVerdict} value={`${risk.riskRating} · ${risk.riskLevel}`} />
      <ShareCheckRow label="Top 10 holders" share={shareFigure(details.top10ConcentrationPct, statsShare(stats, 'top10'))} limit={50} />
      <ShareCheckRow label="Creator holdings" share={shareFigure(details.creatorHoldingsPct, statsShare(stats, 'creator'))} limit={20} />
      <CheckRow label="Creator sold" verdict={details.hasCreatorSold === null ? 'unknown' : details.hasCreatorSold ? 'fail' : 'pass'} value={details.hasCreatorSold === null ? 'Creator sale status was not provided' : details.hasCreatorSold ? 'Yes' : 'No'} />
      <CheckRow label="New coin" verdict={details.isNew === null ? 'unknown' : details.isNew ? 'fail' : 'pass'} value={details.isNew === null ? 'Coin age status was not provided' : details.isNew ? 'Yes' : 'No'} />
      <HolderCountRow served={countNumber(stats?.holderCount)} fromRisk={details.holderCount} />
      <CheckRow label="Age" verdict={age === null || details.isNew === null ? 'unknown' : details.isNew ? 'fail' : 'pass'} value={age} />
      {risk.riskFactors.length ? <KeyValueRow label="Factors" value={<ul className="flex flex-wrap justify-end gap-1.5 text-xs font-semibold">{risk.riskFactors.map((code, index) => <li key={`${code}-${index}`} className="rounded-pill bg-surface-3 px-2 py-0.5 text-text-muted">{riskFactorLabel(code)}</li>)}</ul>} /> : null}
    </dl>
  );
}

function ShareCheckRow({ label, share, limit }: { label: string; share: StatValue<number>; limit: number }) {
  if (share.value === null) return <KeyValueRow label={label} value={<span className="inline-flex items-center gap-1.5"><CheckIcon verdict="unknown" /><NotProvided subject={label} reason={share.reason} /></span>} />;
  return <CheckRow label={label} verdict={share.value > limit ? 'fail' : 'pass'} value={formatShare(share.value)} />;
}

function ServedAuditRows({ audit, now }: { audit: ServedAudit; now: number }) {
  const age = audit.ageSeconds === null ? null : relativeAge(now - audit.ageSeconds * 1000, now);
  return (
    <dl aria-label="Audit checks" className="flex flex-col gap-2 rounded-sm bg-surface-2 px-3 py-1">
      <ShareCheckRow label="Top 10 holders" share={audit.top10Share} limit={50} />
      <ShareCheckRow label="Creator holdings" share={audit.creatorShare} limit={20} />
      <HolderCountRow served={audit.holderCount} fromRisk={null} />
      <KeyValueRow label="Age" value={age} />
    </dl>
  );
}

function AuditTab({ poolAddress, now }: { poolAddress: string; now: number }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const pool = snapshot.data?.pool.poolAddress ?? null;
  const statsHost = statsApiOrigin() !== null;
  const risk = useQuery({
    queryKey: queryKeys.tokenRisk(pool ?? ''),
    queryFn: ({ signal }) => fetchRisk(pool as string, signal),
    enabled: pool !== null && statsHost,
    staleTime: 30_000,
    retry: false,
  });
  if (snapshot.isPending || (pool && statsHost && risk.isPending)) return <Skeleton variant="rows" rows={5} label="audit checks" />;
  if (snapshot.isError || !snapshot.data) return <UnavailableState variant="inline" title="Audit" operation="IF_POOL_STATS" status={null} />;
  if (risk.data) return <AuditRows risk={risk.data} stats={snapshot.data.stats} now={now} />;
  const marker = !statsHost ? unsupported('GET /stats/{p}/risk', null, 'No stats host is configured on this deployment') : risk.error ? toUnsupported('GET /stats/{p}/risk', risk.error) : null;
  const stats = snapshot.data.stats;
  // Without the risk breakdown, the v2 pool statistics still serve holders and the top-10 and creator shares.
  return (
    <div className="flex flex-col gap-2">
      {stats ? <ServedAuditRows audit={auditFromStats(stats, snapshot.data.createdAt, now)} now={now} /> : null}
      {marker ? <UnavailableState variant="inline" title={stats ? 'Risk checks' : 'Audit'} operation={marker.operation} status={marker.status} notServed={marker.notServed} error={marker.error} /> : null}
      {risk.error && !marker ? <p role="alert" className="text-sm text-danger">Risk checks can&apos;t load right now. {userFacingMessage(risk.error)}</p> : null}
      {!stats && !marker && !risk.error ? <UnavailableState variant="inline" title="Audit" operation={snapshot.data.unavailable.stats?.operation ?? 'IF_STATS'} status={snapshot.data.unavailable.stats?.status ?? null} /> : null}
    </div>
  );
}

/* ------------------------------------------------------------- stats */

function StatsTab({ poolAddress, window: selected, now, liveStats }: { poolAddress: string; window: Window; now: number; liveStats: PoolStats | null }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const spec = windows[selected];
  const pool = snapshot.data?.pool.poolAddress ?? null;
  const candles = useCandles(pool, spec.interval, { from: now - spec.ms, to: now, limit: spec.limit });
  // Candles are keyed by the resolved pool: with no pool once resolution settled, the query never runs.
  const series = !pool && !snapshot.isPending ? null : loadable(candles, 'IF_CANDLES');
  const agg = useMemo(() => (series?.state === 'ready' ? aggregate(series.data.data.items) : null), [series]);
  const stats = liveStats ?? snapshot.data?.stats ?? null;
  const seriesLoading = series?.state === 'loading';
  const loading = snapshot.isPending || seriesLoading;

  // The v2 window change (value only on a complete baseline, else its reason); the candle aggregate only without a stats row.
  const change: StatValue<number> | null = stats ? statsChange(stats, selected) : agg?.priceChangePct !== null && agg?.priceChangePct !== undefined ? { value: agg.priceChangePct, reason: null } : null;
  const traders = selected === '24h' && stats ? countNumber(stats.uniqueTraders24h) : null;
  const txns = selected === '24h' && stats ? countNumber(stats.txCount24h) : null;
  const volumeRaw = selected === '24h' && stats ? BigInt(stats.volume24hRaw) : agg ? agg.volume : null;
  const buys = selected === '24h' && stats ? countNumber(stats.buys24h) : null;
  const sells = selected === '24h' && stats ? countNumber(stats.sells24h) : null;

  return (
    <div className="flex flex-col gap-3">
      {series?.state === 'ready' && series.stale ? <p role="status" className="text-xs text-text-faint">Prices may be out of date</p> : null}
      <dl className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="text-text-faint">Price change</dt>
          <dd aria-busy={(loading && change === null) || undefined}>
            {loading && change === null ? <span aria-hidden="true" className="sl-skeleton inline-block h-4 w-14 align-middle" /> : change === null ? <span aria-label="No data" className="font-bold text-text-faint">—</span> : <StatChange change={change} variant="text" size="sm" align="start" decimals={2} />}
          </dd>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="text-text-faint">Volume</dt>
          <dd data-numeric className={`text-sm font-bold tabular-nums ${volumeRaw === null ? 'text-text-faint' : 'text-text'}`} aria-busy={(loading && volumeRaw === null) || undefined}>
            {loading && volumeRaw === null ? <span aria-hidden="true" className="sl-skeleton inline-block h-4 w-14 align-middle" /> : volumeRaw === null ? <span aria-label="No data">—</span> : formatCompactUsd(volumeRaw, { raw: true, compact: true })}
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-3">
        {buys !== null && sells !== null ? <PairedBar left={buys} right={sells} leftLabel="Buys" rightLabel="Sells" /> : (
          <div className="flex flex-col gap-1">
            {agg ? <dl><KeyValueRow className="min-h-8 py-0.5" label="Trades" value={formatCount(agg.trades)} /></dl> : null}
            {selected === '24h' && snapshot.isPending && !stats ? <PairedBarPlaceholder leftLabel="buys" rightLabel="sells" title="Buy and sell counts for 24h" operation="IF_POOL_STATS" loading /> : null}
          </div>
        )}
        {agg ? <PairedBar left={usdlUnits(agg.buyVolume)} right={usdlUnits(agg.sellVolume)} leftLabel="Buy vol" rightLabel="Sell vol" format={formatUnits} /> : null}
        {!agg && series?.state !== 'error' ? <PairedBarPlaceholder leftLabel="buy vol" rightLabel="sell vol" title="Buy and sell volume" operation={series?.state === 'unsupported' ? series.operation : 'IF_CANDLES'} loading={loading} /> : null}
        {series?.state === 'unsupported' && series.retry ? <UnavailableState variant="inline" title="Buy and sell volume" operation={series.operation} status={series.status} notServed={series.notServed} error={series.error} onRetry={series.retry} /> : null}
        {series?.state === 'error' ? <p role="alert" className="text-xs text-danger">Buy and sell volume can&apos;t load right now. {userFacingMessage(series.error)} <button type="button" onClick={series.retry} className="font-semibold underline">Try again</button></p> : null}
        {traders !== null || txns !== null ? (
          <dl className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-baseline gap-1.5"><dt className="text-text-faint">Traders</dt><dd data-numeric className="text-sm font-bold tabular-nums text-text">{traders === null ? '—' : formatCount(traders)}</dd></div>
            <div className="flex items-baseline gap-1.5"><dt className="text-text-faint">Txns</dt><dd data-numeric className="text-sm font-bold tabular-nums text-text">{txns === null ? '—' : formatCount(txns)}</dd></div>
          </dl>
        ) : null}
      </div>
    </div>
  );
}

/** Stats (5m / 1h / 24h) and Audit tabs for the right rail. */
export default function StatsAuditPanel({ poolAddress, liveStats }: { poolAddress: string; liveStats: PoolStats | null }) {
  const [tab, setTab] = useState<Tab>('stats');
  const [range, setRange] = useState<Window>('24h');
  const now = useMinuteClock();
  return (
    <section aria-label="Stats and audit" className="flex flex-col gap-3 rounded-md bg-surface-1 p-3">
      <TabStrip<Tab>
        tabs={[{ id: 'stats', label: 'Stats' }, { id: 'audit', label: 'Audit' }]}
        active={tab}
        onChange={setTab}
        label="Stats and audit"
        variant="filled"
        idPrefix="coin-stats"
        trailing={tab === 'stats' ? <SegmentedControl<Window> options={windowOptions} value={range} onChange={setRange} label="Stats window" size="sm" /> : null}
      />
      <div role="tabpanel" id={`coin-stats-panel-${tab}`} aria-labelledby={`coin-stats-tab-${tab}`}>
        {tab === 'stats' ? <StatsTab poolAddress={poolAddress} window={range} now={now} liveStats={liveStats} /> : <AuditTab poolAddress={poolAddress} now={now} />}
      </div>
    </section>
  );
}
