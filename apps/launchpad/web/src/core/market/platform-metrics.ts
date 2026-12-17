import { formatUtc } from '@/utils/utc';
import type { OperationInput, Operations, V2ContractTypes } from '@kindle/sdk';

export type PlatformData = V2ContractTypes['PlatformData'];
export type PlatformWindow = OperationInput<'IF_PLATFORM'>['query']['window'];

/** The window the platform footer shows; core/api serves only `24h` (any other window answers 501 FEATURE_UNAVAILABLE). */
export const PLATFORM_WINDOW = '24h' as const;

/**
 * Interface 2.2.0 platform aggregates on the IF_PLATFORM envelope. They are
 * optional in the contract: absent (`undefined`) from a producer older than
 * 2.2.0, so the footer can tell "not served" from a value. Raw unsigned
 * integer strings like the contract fields.
 */
export interface UpcomingPlatformFields {
  /** Sum of pool market caps, raw USDL (6 decimals). */
  totalMarketCapUsdlRaw?: string | null;
  /** Trades in the window. */
  trades?: string | null;
  /** Pools launched in the window. */
  newPools?: string | null;
}
const upcomingFields = ['totalMarketCapUsdlRaw', 'trades', 'newPools'] as const satisfies readonly (keyof UpcomingPlatformFields)[];

export interface PlatformMetricsV2 extends UpcomingPlatformFields {
  window: PlatformWindow;
  /** Traded volume in the window, raw USDL (6 decimals). */
  volumeUsdlRaw: string;
  /** Pools launched (all time, core/stats-workers totalTokensLaunched). */
  pools: string;
  /** Distinct trading wallets in the window. */
  activeWallets: string;
  /** Time the figures refer to (the envelope's generatedAt: the end of their windows). */
  generatedAt: string;
  /** Envelope quality: `stale` while the canonical source the figures come from is behind. */
  quality?: PlatformQuality;
  /** Chain time of the source block the figures stand at (watermark.observedAt); null when the envelope carries no watermark. */
  sourceObservedAt?: string | null;
}

export type PlatformQuality = V2ContractTypes['PlatformResponse']['quality'];

/** The chain time stale figures stand at, as a short local date and time; null when `iso` is not a valid instant. */
export function dataAsOfTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  // Keep the freshness clock beside the retry control on narrow charts.
  return formatUtc(at).slice(11, 16) + ' UTC';
}

/** "Data as of <time>" for figures served from a source that is behind; null when the time is not a valid instant. */
export function dataAsOfLabel(iso: string | null | undefined): string | null {
  const time = dataAsOfTime(iso);
  return time === null ? null : `Data as of ${time}`;
}

/**
 * The chain time the platform figures stand at while their envelope is
 * stale: the watermark's observedAt, else generatedAt (the end of the
 * figures' windows). Null while the envelope is current.
 */
export function platformAsOf(data: Pick<PlatformMetricsV2, 'quality' | 'sourceObservedAt' | 'generatedAt'>): string | null {
  if (data.quality !== 'stale') return null;
  const iso = data.sourceObservedAt ?? data.generatedAt;
  return dataAsOfTime(iso) === null ? null : iso;
}

const RAW = /^(0|[1-9][0-9]{0,77})$/;

/** The 2.2.0 fields the envelope carries, validated; absent ones stay absent so the footer can tell "not served" from "served". */
export function upcomingPlatformFields(data: PlatformData): UpcomingPlatformFields {
  const row = data as PlatformData & Record<string, unknown>;
  const out: UpcomingPlatformFields = {};
  for (const field of upcomingFields) {
    const value = row[field];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== 'string' || !RAW.test(value))) throw new TypeError(`Invalid platform metric ${field}`);
    out[field] = value;
  }
  return out;
}

/**
 * IF_PLATFORM `GET /v2/platform/metrics?window=24h` on core/api
 * (internal/rest/pool_reads.go platformMetricsV2, registered at
 * compatibility.go:93). The envelope carries volume, pool count and active
 * wallets, plus (2.2.0) total market cap, trades and new pools; a quarantined
 * envelope is rejected. Each invocation reads through Operations again; this adapter owns no cache.
 */
export async function fetchPlatformMetricsV2(operations: Operations, signal?: AbortSignal, window: PlatformWindow = PLATFORM_WINDOW): Promise<PlatformMetricsV2> {
  const response = await operations.call('IF_PLATFORM', { query: { window } }, { signal });
  return platformMetricsFromResponse(response, window);
}

export function platformMetricsFromResponse(response: V2ContractTypes['PlatformResponse'], window: PlatformWindow = PLATFORM_WINDOW): PlatformMetricsV2 {
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined') throw new Error('Platform metrics integrity quarantined');
  const { volumeUsdlRaw, pools, activeWallets } = response.data;
  return { window, volumeUsdlRaw, pools, activeWallets, ...upcomingPlatformFields(response.data), generatedAt: response.generatedAt, quality: response.quality, sourceObservedAt: response.watermark?.observedAt ?? null };
}
