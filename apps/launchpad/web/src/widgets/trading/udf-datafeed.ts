import { CANDLE_PAGE_LIMIT } from './chart-tap';
import type { ChartOpening } from './chart-opening';
import { chartFormatter, chartQuote } from './chart-quote';
import { displayCoinText } from '@/utils/coin-text';
import { launchpadGeometry, launchpadMarkColors } from '@/app/presentation-tokens';
import { dataApiUrl } from '@/core/sdk-config';
import { CHART_UDF_ROUTES, chartsOrigin } from '@/core/charts-udf';
import { unsupportedStatuses } from '@/core/market/unsupported';
import { marketResourceKey, marketResourcePaceKey, marketRetryPace } from '@/core/retry-pace';
import { isTransientError, readRetryFields } from '@/core/transient-retry';
import { reportUserFacingError } from '@/core/user-facing-error';
import { beforeFirstFrameTransport } from '@/core/realtime/topic-snapshot';
import { getPublicClient } from '@/core/wallet-sdk/client';
import { HEARTBEAT_LIVENESS_MS } from '@/page-modules/token/market-presentation';
import type { Preview } from '@/page-modules/token/trade-preview';
import { tradePreviewChartEnabled } from '@/page-modules/token/trade-preview';
import { TradePreviewLayer } from './trade-preview-layer';
import { decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { parseAbi, type Address } from 'viem';
import type {
  LibrarySymbolInfo,
  ResolutionString,
} from '../../../public/charting_library/charting_library';

const POLL_INTERVAL = 1000;
export const CHART_WINDOW_CANDLES = 5000;
// A populated candle takes about 5 KB before compression. Leave room for the envelope and cursor.
export { CANDLE_PAGE_LIMIT };
const RETRY_PAGE_LIMIT = Math.max(1, Math.floor(CANDLE_PAGE_LIMIT / 2));
export const CHART_METADATA_DEADLINE_MS = 15000;

export type ChartMode = 'price' | 'mcap';
export type ChartStreamState =
  | 'connecting'
  | 'snapshotting'
  | 'replaying'
  | 'live'
  | 'degraded'
  | 'offline'
  | 'resync_required'
  | 'closed';

type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type CanonicalSupply = { raw: string; decimals: number };
type CanonicalCandle = V2ContractTypes['Candle'];

export function classifyChartWatermark(
  kept: V2ContractTypes['Watermark'] | null,
  incoming: V2ContractTypes['Watermark'],
  fromHistory: boolean
): 'advance' | 'older' | 'conflict' {
  if (kept === null) return 'advance';
  const keptHeight = BigInt(kept.height);
  const incomingHeight = BigInt(incoming.height);
  if (incomingHeight < keptHeight) return fromHistory ? 'older' : 'conflict';
  if (
    incomingHeight === keptHeight &&
    incoming.blockHash.toLowerCase() !== kept.blockHash.toLowerCase()
  )
    return 'conflict';
  return 'advance';
}

function displayRatio(numerator: string, denominator: string, supply?: CanonicalSupply): number {
  if (
    !/^(0|[1-9][0-9]*)$/.test(numerator) ||
    !/^[1-9][0-9]*$/.test(denominator) ||
    numerator.length > 1024 ||
    denominator.length > 1024
  )
    throw new Error('Invalid canonical price ratio');
  let n = BigInt(numerator),
    d = BigInt(denominator);
  if (supply) {
    if (
      !/^(0|[1-9][0-9]{0,77})$/.test(supply.raw) ||
      BigInt(supply.raw) >= 1n << 256n ||
      !Number.isSafeInteger(supply.decimals) ||
      supply.decimals < 0 ||
      supply.decimals > 255
    )
      throw new Error('Invalid verified token supply');
    n *= BigInt(supply.raw);
    d *= 10n ** BigInt(supply.decimals);
  }
  if (n === 0n) return 0;
  let exponent = n.toString().length - d.toString().length;
  if (exponent >= 0 ? n < d * 10n ** BigInt(exponent) : n * 10n ** BigInt(-exponent) < d)
    exponent--;
  const shift = 17 - exponent;
  const scaledN = shift >= 0 ? n * 10n ** BigInt(shift) : n;
  const scaledD = shift >= 0 ? d : d * 10n ** BigInt(-shift);
  let rounded = scaledN / scaledD;
  const remainder = scaledN % scaledD;
  if (remainder * 2n > scaledD || (remainder * 2n === scaledD && rounded % 2n === 1n)) rounded++;
  const value = Number(`${rounded}e${exponent - 17}`);
  if (!Number.isFinite(value) || value === 0)
    throw new Error('Canonical value cannot be represented by chart display');
  return value;
}

// v3 carries the previous close as the open, including across empty intervals.
// Only the first bucket uses its own first swap as the opening source.
function isMark(candle: CanonicalCandle) {
  return candle.seriesModelVersion === 'qualified-mark-v3';
}

function firstMark(candle: CanonicalCandle) {
  const position = candle.open.source.position;
  return isMark(candle) && position !== null &&
    position.transactionHash === candle.firstPosition.transactionHash &&
    position.logIndex === candle.firstPosition.logIndex;
}

export function canonicalCandleToDisplayBar(
  value: unknown,
  mode: ChartMode = 'price',
  supply?: CanonicalSupply
): Bar {
  const candle = decodeV2Contract('Candle', value);
  if (mode === 'mcap' && !supply)
    throw new Error('Market cap unavailable without verified token supply');
  const time = Date.parse(candle.start);
  if (!Number.isSafeInteger(time) || time < 0) throw new Error('Invalid canonical candle time');
  const convert = (price: CanonicalCandle['open']) =>
    displayRatio(price.numerator, price.denominator, mode === 'mcap' ? supply : undefined);
  const base = candle.open.baseAsset,
    quote = candle.open.quoteAsset;
  if (
    base.kind !== 'erc20' ||
    base.chainId !== '125' ||
    base.address === null ||
    base.decimals === null ||
    quote.kind !== 'erc20' ||
    quote.chainId !== '125' ||
    quote.address === null ||
    quote.decimals !== 6
  )
    throw new Error('Canonical candle assets unavailable');
  const development = candle.seriesModelVersion === 'development-positioned-candles-v1';
  for (const price of [candle.open, candle.high, candle.low, candle.close]) {
    if (
      price.baseAsset.address?.toLowerCase() !== base.address.toLowerCase() ||
      price.baseAsset.chainId !== base.chainId ||
      price.baseAsset.decimals !== base.decimals ||
      price.quoteAsset.address?.toLowerCase() !== quote.address.toLowerCase() ||
      price.quoteAsset.chainId !== quote.chainId ||
      price.quoteAsset.decimals !== 6 ||
      price.source.kind !== candle.open.source.kind ||
      !(price.source.kind === 'post_swap_spot' && price.source.amountBasis === 'effective_reserves' ||
        !development && !isMark(candle) && price.source.kind === 'gross_execution' && price.source.amountBasis === 'paid_input') ||
      price.source.position === null ||
      price.source.sourceEventId === null ||
      (!development && price.source.sourceReference === null)
    )
      throw new Error('Canonical candle price provenance mismatch');
  }
  return {
    time,
    open: convert(candle.open),
    high: convert(candle.high),
    low: convert(candle.low),
    close: convert(candle.close),
    volume: displayRatio(candle.volumeUsdlRaw, '1000000'),
  };
}

/**
 * The bar as the chart draws it: it opens at `open` (the close of the candle before it, or the
 * coin's starting price for its first candle) and its high and low contain that open. Time, close
 * and volume stay as served. Without a known opening value the served bar is drawn unchanged.
 */
export function continuousBar(bar: Bar, open: number | undefined): Bar {
  if (open === undefined || !Number.isFinite(open)) return bar;
  return { ...bar, open, high: Math.max(bar.high, open), low: Math.min(bar.low, open) };
}

export type ChartPriceRatio = { numerator: string; denominator: string };
function ratioBelow(left: ChartPriceRatio, right: ChartPriceRatio): boolean {
  return (
    BigInt(left.numerator) * BigInt(right.denominator) <
    BigInt(right.numerator) * BigInt(left.denominator)
  );
}

/** Where a coin's first candle opens: the pool's virtual quote reserve over the token's total supply. */
export type ChartStartingReference = { price: ChartPriceRatio; valuation: ChartPriceRatio };
export function chartStartingReference(
  value: unknown,
  poolAddress: string
): ChartStartingReference | null {
  const response = decodeV2Contract('PoolDetailResponse', value);
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined')
    return null;
  return startingReference(response.data.pool, response.data.token, poolAddress);
}

function startingReference(
  pool: V2ContractTypes['Pool'],
  token: V2ContractTypes['Token'],
  poolAddress: string
): ChartStartingReference | null {
  if (
    pool.poolAddress.toLowerCase() !== poolAddress.toLowerCase() ||
    token.address.toLowerCase() !== pool.tokenAddress.toLowerCase() ||
    token.supplyQuality !== 'verified' ||
    token.totalSupplyRaw === null ||
    token.decimalsQuality !== 'verified' ||
    token.decimals === null ||
    !Number.isSafeInteger(token.decimals) ||
    token.decimals < 0 ||
    token.decimals > 77 ||
    !/^[1-9][0-9]{0,77}$/.test(token.totalSupplyRaw) ||
    !/^[1-9][0-9]{0,77}$/.test(pool.virtualUsdlReserveRaw)
  )
    return null;
  const quote = 10n ** BigInt(pool.quoteAssetDecimals);
  // ReserveLib.getPrice truncates to WAD before the supply multiplication.
  const supply = BigInt(token.totalSupplyRaw);
  if (token.decimals === 6 && pool.quoteAssetDecimals === 6) {
    const wad = BigInt(pool.virtualUsdlReserveRaw) * 10n ** 18n / supply;
    return {
      price: { numerator: String(wad), denominator: String(10n ** 18n) },
      valuation: { numerator: String(wad * supply), denominator: String(10n ** 18n * quote) },
    };
  }
  return {
    price: {
      numerator: (BigInt(pool.virtualUsdlReserveRaw) * 10n ** BigInt(token.decimals)).toString(),
      denominator: (BigInt(token.totalSupplyRaw) * quote).toString(),
    },
    valuation: { numerator: pool.virtualUsdlReserveRaw, denominator: quote.toString() },
  };
}

export async function fetchCanonicalCandlePage(
  poolAddress: string,
  resolution: string,
  from: string,
  to: string,
  limit = CANDLE_PAGE_LIMIT,
  cursor?: string,
  signal?: AbortSignal,
  apiOrigin?: string,
  onRetry?: (deadline: number) => void,
  take?: ChartOpening['take']
) {
  limit = Math.min(limit, CANDLE_PAGE_LIMIT);
  const request = decodeV2Contract('CandlesRequest', {
    poolAddress,
    interval: chartResolution(resolution).timeframe,
    from,
    to,
    limit,
    ...(cursor ? { cursor } : {}),
  });
  const url = new URL(
    `/v2/pools/${encodeURIComponent(request.poolAddress)}/candles`,
    apiOrigin ?? dataApiUrl('/')
  );
  for (const [key, value] of Object.entries({
    interval: request.interval,
    from,
    to,
    limit: String(limit),
    ...(cursor ? { cursor } : {}),
  }))
    url.searchParams.set(key, value);
  return marketRetryPace.readChart(
    marketResourceKey(url),
    async (signal) => {
      const requestPage = () => fetch(url.toString(), {
        signal,
        headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
      });
      let response = await (take?.(url, signal) ?? requestPage());
      let body = response.ok ? await response.text() : undefined;
      // A zero-byte success is not proof of a gap. Re-read once in place.
      if (body === '') {
        signal.throwIfAborted();
        response = await requestPage();
        body = undefined;
      }
      if (!response.ok)
        throw Object.assign(new Error(`Canonical candles: HTTP ${response.status}`), {
          status: response.status,
          ...(await readRetryFields(response)),
        });
      const schemaVersion = response.headers.get('X-Schema-Version');
      if (schemaVersion !== null && schemaVersion !== '2')
        throw new Error('Canonical candle schema negotiation failed');
      return decodeChartPage(body === undefined ? await response.json() : JSON.parse(body), poolAddress, request.interval, from, to);
    },
    signal,
    marketResourcePaceKey(url),
    onRetry
  );
}

export function decodeChartPage(body: unknown, poolAddress: string, interval: string, from: string, to: string) {
  const page = decodeV2Contract('CandlesResponse', body);
  if (page.quality === 'quarantined' || page.watermark?.integrity === 'quarantined')
    throw new Error('Canonical candle integrity quarantined');
  let previous = -1;
  for (const candle of page.data.items) {
    const start = Date.parse(candle.start);
    if (
      candle.poolAddress.toLowerCase() !== poolAddress.toLowerCase() ||
      candle.interval !== interval ||
      candle.snapshotId !== page.data.snapshotId ||
      candle.seriesModelVersion !== page.data.seriesModelVersion ||
      start <= previous ||
      start < Date.parse(from) ||
      start >= Date.parse(to)
    )
      throw new Error('Canonical candle snapshot scope mismatch');
    previous = start;
  }
  return page;
}

// Only a complete series with authoritative opens can be drawn before the
// replay has its predecessor, valuations and live market state.
type OpeningPage = ReturnType<typeof decodeChartPage>;

// Keep seed and predecessor probes bounded even when the prefix spans years.
// Two pages cover the former 50-row window. If still incomplete, the caller
// falls back to ordinary history or narrows the search as before.
export async function extendCandleProbe(page: OpeningPage, read: (cursor: string) => Promise<OpeningPage>) {
  if (!page.nextCursor || page.quality === 'stale') return page;
  const next = await read(page.nextCursor);
  const last = page.data.items.at(-1);
  const first = next.data.items[0];
  if (page.data.snapshotId !== next.data.snapshotId || page.revision !== next.revision ||
      page.data.seriesModelVersion !== next.data.seriesModelVersion ||
      next.nextCursor === page.nextCursor || !last || !first || Date.parse(last.start) >= Date.parse(first.start))
    throw new Error('Inconsistent candle continuation');
  return {
    ...next,
    watermark: page.watermark && next.watermark,
    data: { ...next.data, items: [...page.data.items, ...next.data.items] },
  };
}

function usableOpeningPage(page: OpeningPage) {
  return page.quality !== 'stale' && !!page.watermark && !page.nextCursor &&
    page.data.items.length > 0 && page.data.items.every(isMark);
}

export function needsEarlierCandles(page: OpeningPage) {
  return usableOpeningPage(page) && !firstMark(page.data.items[0]);
}

export function openingPriceBars(page: OpeningPage, earlier?: OpeningPage) {
  if (!usableOpeningPage(page)) return;
  let items = page.data.items;
  if (!firstMark(items[0])) {
    // Both windows are independently decoded against adjacent ranges.
    // Never bridge a revision change or guess across a missing predecessor.
    if (!earlier || !usableOpeningPage(earlier) ||
        earlier.data.snapshotId !== page.data.snapshotId || earlier.revision !== page.revision ||
        !firstMark(earlier.data.items[0])) return;
    const prior = earlier.data.items.at(-1)!;
    if (prior.interval !== items[0].interval || prior.poolAddress !== items[0].poolAddress ||
        Date.parse(prior.start) >= Date.parse(items[0].start) ||
        canonicalChartContent(prior.close) !== canonicalChartContent(items[0].open)) return;
    items = [...earlier.data.items, ...items];
  }
  return items.map(item => canonicalCandleToDisplayBar(item));
}

// The preview describes only the page already in hand. It does not establish
// where the interactive series begins, so a predecessor is unnecessary here.
export function previewPriceBars(page: OpeningPage) {
  if (page.quality === 'stale' || !page.watermark) return;
  const { items } = page.data;
  // Do not draw a line across a gap or substitute an older close for a missing last one.
  let start = items.length;
  while (start > 0) {
    const candle = items[start - 1];
    const status = 'completenessStatus' in candle ? candle.completenessStatus : undefined;
    if (status !== 'live_interval' && status !== 'interval_elapsed' && status !== 'complete_through_watermark') break;
    start--;
  }
  if (start === items.length) return;
  return items.slice(start).map(item => canonicalCandleToDisplayBar(item));
}

function canonicalChartContent(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalChartContent).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalChartContent(entry)}`)
      .join(',')}}`;
  const result = JSON.stringify(value);
  if (result === undefined) throw new Error('Non-JSON canonical candle');
  return result;
}

export class CanonicalCandleRevisionMerge {
  private readonly candles = new Map<string, { revision: bigint; content: string }>();
  constructor(private readonly evict: (key: string) => void = () => {}) {}
  get size() {
    return this.candles.size;
  }
  clear() {
    this.candles.clear();
  }
  accept(value: unknown, pool: string, interval: string): 'apply' | 'ignore' | 'resync' {
    let candle: CanonicalCandle;
    try {
      candle = decodeV2Contract('Candle', value);
    } catch {
      return 'resync';
    }
    if (candle.poolAddress.toLowerCase() !== pool.toLowerCase() || candle.interval !== interval)
      return 'resync';
    const key = `${candle.poolAddress.toLowerCase()}:${candle.interval}:${candle.start}`;
    const revision = BigInt(candle.revision);
    const content = canonicalChartContent({
      prices: [candle.open, candle.high, candle.low, candle.close].map((price) => ({
        numerator: price.numerator,
        denominator: price.denominator,
      })),
      volumeUsdlRaw: candle.volumeUsdlRaw,
      volumeTokenRaw: candle.volumeTokenRaw,
      buyVolumeUsdlRaw: candle.buyVolumeUsdlRaw,
      sellVolumeUsdlRaw: candle.sellVolumeUsdlRaw,
      trades: candle.trades,
    });
    const old = this.candles.get(key);
    if (old && revision < old.revision) return 'ignore';
    if (old && revision === old.revision) return content === old.content ? 'ignore' : 'resync';
    if (!old && this.candles.size >= CHART_WINDOW_CANDLES) {
      const oldest = this.candles.keys().next().value!;
      this.candles.delete(oldest);
      this.evict(oldest);
    }
    this.candles.delete(key);
    this.candles.set(key, { revision, content });
    return 'apply';
  }
}

// Same nine-alias vocabulary as the UDF REST boundary; no fallback aliases.
export const CHART_RESOLUTIONS = {
  '1': { timeframe: '1m', seconds: 60 },
  '5': { timeframe: '5m', seconds: 300 },
  '15': { timeframe: '15m', seconds: 900 },
  '60': { timeframe: '1h', seconds: 3600 },
  '240': { timeframe: '4h', seconds: 14400 },
  '1D': { timeframe: '1d', seconds: 86400 },
  D: { timeframe: '1d', seconds: 86400 },
  '1W': { timeframe: '1w', seconds: 604800 },
  W: { timeframe: '1w', seconds: 604800 },
} as const;
function chartResolution(resolution: string) {
  if (!Object.prototype.hasOwnProperty.call(CHART_RESOLUTIONS, resolution))
    throw new Error(`Unsupported chart resolution: ${resolution}`);
  return CHART_RESOLUTIONS[resolution as keyof typeof CHART_RESOLUTIONS];
}
export function resolutionToWsTimeframe(resolution: string): string {
  return chartResolution(resolution).timeframe;
}
export function resolutionToSeconds(resolution: string): number {
  return chartResolution(resolution).seconds;
}

function barKey(b: Bar): string {
  return `${b.time}|${b.open}|${b.high}|${b.low}|${b.close}|${b.volume}`;
}

export { CHART_UDF_ROUTES, chartsOrigin };

const chartRecord = (value: unknown, what: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Invalid ${what}`);
  return Object.fromEntries(Object.entries(value));
};

/** The supported aliases a charts document lists, without the D/W duplicates of 1D/1W. */
function chartResolutionList(value: unknown): ResolutionString[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    !value.every(
      (item) =>
        typeof item === 'string' && Object.prototype.hasOwnProperty.call(CHART_RESOLUTIONS, item)
    )
  )
    throw new Error('Invalid chart resolutions');
  const aliases = new Set(value.map((item) => (item === 'D' ? '1D' : item === 'W' ? '1W' : item)));
  return Object.keys(CHART_RESOLUTIONS).filter((alias) => aliases.has(alias)) as ResolutionString[];
}

/** Chart library configuration from GET /v2/udf/config. */
export function chartLibraryConfig(value: unknown) {
  const config = chartRecord(value, 'chart configuration');
  if (config.supports_time !== true) throw new Error('Chart configuration without server time');
  return {
    supported_resolutions: chartResolutionList(config.supported_resolutions),
    supports_marks: false,
    supports_timescale_marks: false,
    supports_time: true,
    exchanges: [],
    symbols_types: [],
  };
}

export function chartVariableTickSize(pricescale: number): string | undefined {
  if (
    !Number.isSafeInteger(pricescale) ||
    pricescale < 10 ||
    !/^10*$/.test(String(pricescale))
  )
    return undefined;
  const scaleDecimals = String(pricescale).length - 1;
  if (scaleDecimals >= 12) return undefined;
  const decimal = (places: number) =>
    places > 0 ? `0.${'0'.repeat(places - 1)}1` : `1${'0'.repeat(-places)}`;
  const ticks: string[] = [];
  for (let places = 12; places > scaleDecimals; places--)
    ticks.push(decimal(places), decimal(places - 4));
  ticks.push(decimal(scaleDecimals));
  return ticks.join(' ');
}

/** Venue name the chart library displays (legend, symbol description, tooltips). */
const CHART_VENUE_NAME = 'incipio';

/**
 * Chart symbol information from GET /v2/udf/symbols (verified pool metadata).
 * The served exchange fields are validated, then displayed as the product name
 * whatever identifier the charts service sent.
 */
export function chartSymbolInfo(
  value: unknown,
  poolAddress: string,
  mode: ChartMode
): LibrarySymbolInfo {
  const info = chartRecord(value, 'chart symbol');
  const text = (key: string, max = 200) => {
    const item = info[key];
    if (typeof item !== 'string' || !item || item.length > max)
      throw new Error(`Invalid chart symbol ${key}`);
    return item;
  };
  const pool = poolAddress.toLowerCase();
  if (
    text('poolAddress') !== pool ||
    text('name') !== pool ||
    text('ticker') !== pool ||
    info.chainId !== '125'
  )
    throw new Error('Chart symbol does not describe this pool');
  const pricescale = info.pricescale;
  if (
    typeof pricescale !== 'number' ||
    !Number.isSafeInteger(pricescale) ||
    pricescale < 10 ||
    !/^10*$/.test(String(pricescale))
  )
    throw new Error('Invalid chart symbol pricescale');
  if (info.minmov !== 1 || info.currency_code !== 'USDL' || info.timezone !== 'Etc/UTC')
    throw new Error('Invalid chart symbol quote or timezone');
  const description = displayCoinText(
    text('description', 160),
    typeof info.tokenAddress === 'string' ? info.tokenAddress : pool
  );
  text('full_name', 64);
  const type = text('type', 32);
  const session = text('session', 32);
  text('exchange', 64);
  text('listed_exchange', 64);
  const variableTickSize = mode === 'price' ? chartVariableTickSize(pricescale) : undefined;
  return {
    name: pool,
    ticker: pool,
    description: mode === 'mcap' ? `${description} (MCap)` : description,
    type,
    session,
    exchange: CHART_VENUE_NAME,
    listed_exchange: CHART_VENUE_NAME,
    timezone: 'Etc/UTC',
    has_intraday: info.has_intraday === true,
    has_weekly_and_monthly: info.has_weekly_and_monthly === true,
    supported_resolutions: chartResolutionList(info.supported_resolutions),
    // Market-cap values are in the thousands: 2 decimal places. Price uses the verified display precision.
    pricescale: mode === 'mcap' ? 100 : pricescale,
    currency_code: 'USDL',
    has_empty_bars: info.has_empty_bars === true,
    minmov: 1,
    ...(variableTickSize === undefined ? {} : { variable_tick_size: variableTickSize }),
    format: 'price',
    data_status: 'streaming',
  };
}

/** onReady / resolveSymbol / getServerTime over CHART_UDF_ROUTES; bars and live candles are owned by createReplayUdfDatafeed. */
function createChartMetadataFeed(
  poolAddress: string,
  mode: ChartMode,
  origin: string | undefined,
  onFailure: (reason: string | null) => void,
  take?: ChartOpening['take']
) {
  let disposed = false;
  const requests = new Set<AbortController>();
  const failures = new Map<string, string>();
  const retries = new Map<string, () => void>();
  async function get(path: string, params?: Record<string, string>): Promise<unknown> {
    if (disposed) throw new DOMException('Datafeed disposed', 'AbortError');
    const controller = new AbortController();
    requests.add(controller);
    const deadline = setTimeout(
      () => controller.abort(new Error('Chart metadata deadline exceeded')),
      CHART_METADATA_DEADLINE_MS
    );
    try {
      const url = new URL(path, chartsOrigin(origin));
      if (params)
        for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      const response = await (take?.(url, controller.signal) ?? fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }));
      if (!response.ok) throw new Error(`Trading charts ${path}: HTTP ${response.status}`);
      const body: unknown = await response.json();
      controller.signal.throwIfAborted();
      return body;
    } finally {
      clearTimeout(deadline);
      requests.delete(controller);
    }
  }
  // Only the opening documents are independent of the library. Each is
  // consumed once so that a retry always gets a new response.
  const opening = new Map<string, Promise<unknown>>();
  const symbolParams = { symbol: poolAddress.toLowerCase() };
  function prepareMetadata() {
    if (disposed) return;
    for (const path of [CHART_UDF_ROUTES.config, CHART_UDF_ROUTES.symbols]) {
      if (opening.has(path)) continue;
      const pending = get(path, path === CHART_UDF_ROUTES.symbols ? symbolParams : undefined);
      // The widget may attach after a rejection, or never attach at all.
      void pending.catch(() => {});
      opening.set(path, pending);
    }
  }
  function request<T>(
    path: string,
    parse: (body: unknown) => T,
    callback: (value: T) => void,
    params?: Record<string, string>,
    onError?: (error: string) => void
  ) {
    const run = () => {
      if (disposed) return;
      const pending = opening.get(path) ?? get(path, params);
      opening.delete(path);
      void pending
        .then(parse)
        .then((value) => {
          if (disposed) return;
          failures.delete(path);
          retries.delete(path);
          onFailure(failures.values().next().value ?? null);
          callback(value);
        })
        .catch((error) => {
          if (disposed) return;
          const reason = reportUserFacingError(
            error,
            "Chart can't load right now",
            'chart metadata'
          );
          failures.set(path, reason);
          retries.set(path, run);
          onFailure(reason);
          onError?.(reason);
        });
    };
    run();
  }
  return {
    prepareMetadata,
    requestCount: () => requests.size,
    retry: () => {
      const pending = [...retries.values()];
      retries.clear();
      pending.forEach((run) => run());
    },
    dispose: () => {
      disposed = true;
      requests.forEach((controller) => controller.abort());
      requests.clear();
      opening.clear();
      retries.clear();
      failures.clear();
    },
    onReady: (callback: (config: Record<string, unknown>) => void) =>
      request(CHART_UDF_ROUTES.config, chartLibraryConfig, callback),
    searchSymbols: (
      _input: string,
      _exchange: string,
      _type: string,
      onResult: (result: never[]) => void
    ) => {
      if (!disposed) onResult([]);
    },
    resolveSymbol: (
      _symbolName: string,
      onResolve: (info: LibrarySymbolInfo) => void,
      onError: (error: string) => void
    ) =>
      request(
        CHART_UDF_ROUTES.symbols,
        (value) => chartSymbolInfo(value, poolAddress, mode),
        onResolve,
        symbolParams,
        onError
      ),
    getServerTime: (callback: (time: number) => void) =>
      request(
        CHART_UDF_ROUTES.time,
        (value) => {
          if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
            throw new Error('Invalid chart server time');
          return value;
        },
        callback
      ),
  };
}

export function chartMeasurementUtcNs(): string {
  if (typeof performance === 'undefined') throw new Error('Browser monotonic clock unavailable');
  return (
    BigInt(Math.round(performance.timeOrigin * 1000000)) +
    BigInt(Math.round(performance.now() * 1000000))
  ).toString();
}
function publishChartMeasurement(value: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  const view = typeof document === 'undefined' ? window : document.defaultView;
  view?.dispatchEvent(new view.CustomEvent('sidiora:chart-measurement-v1', { detail: value }));
}

export type ChartFreshness = {
  sourceObservedAt: string | null;
  lastReceivedAt: number | null;
  lastSourceHeight: string | null;
  connectionStatus: ChartStreamState;
  lagReason: string | null;
};
export type ChartReplayBinding = {
  transport: import('@kindle/sdk').StreamTransportV2;
  signal: AbortSignal;
};
export interface ChartMarketSource {
  chartDetail?(): Partial<import('@/core/market/pool-resolver').PoolSnapshot> | null | undefined;
  chartTrades?(cursor: string | null, refresh: boolean): Promise<V2ContractTypes['TradesResponse']>;
  getSnapshot(): {
    firstStateReady: boolean;
    noTradesYet: boolean;
    stats?: V2ContractTypes['PoolStats'] | null;
    rows?: readonly V2ContractTypes['Trade'][];
    fill?: import('@/core/market/live-fill').LiveFill;
  };
  subscribeCandles?(options: import('@/core/realtime/data-stream').MarketTopicSubscription): () => void;
  subscribe(listener: () => void): () => void;
}
let chartReplayBinding: ChartReplayBinding | undefined;
const replayBindingListeners = new Set<() => void>();
export function chartReplayListenerCount(): number {
  return replayBindingListeners.size;
}
export function registerChartReplayTransport(binding: ChartReplayBinding): () => void {
  binding.signal.throwIfAborted();
  binding = { ...binding, transport: beforeFirstFrameTransport(binding.transport) };
  chartReplayBinding = binding;
  replayBindingListeners.forEach((listener) => listener());
  const release = () => {
    if (chartReplayBinding !== binding) return;
    chartReplayBinding = undefined;
    replayBindingListeners.forEach((listener) => listener());
  };
  binding.signal.addEventListener('abort', release, { once: true });
  return () => {
    binding.signal.removeEventListener('abort', release);
    release();
  };
}

type ReplayChartSubscription = {
  guid: string;
  resolution: string;
  tick: (bar: Bar) => void;
  reset: () => void;
  alive: boolean;
  generation: number;
  requests: Set<AbortController>;
  connection?: { send(frame: V2ContractTypes['Subscribe']): void; close(): void };
  operation?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  retryTimer?: ReturnType<typeof setTimeout>;
  livenessTimer?: ReturnType<typeof setTimeout>;
  merge: CanonicalCandleRevisionMerge;
  cursor: string | null;
  sequence: bigint;
  watermark: V2ContractTypes['Watermark'] | null;
  pending: V2ContractTypes['CandleEvent'][];
  pendingBytes: number;
  acknowledged: boolean;
  replaying: boolean;
  loading: number;
  checkpoint: string | null;
  snapshotReady: boolean;
  waitingForCandle: boolean;
  failures: number;
  retries: number;
  lastTime: number;
  lastBarKey: string;
  previewBarTime?: number;
  freshness: ChartFreshness;
};

export const VALUATION_HISTORY_OPERATION = 'GET /v2/udf/history?mode=total_supply_valuation';
/** The valuation history route answered with a status that means it is not served at this origin (core/trading-charts RegisterProductionUDF only). */
export class ValuationUnavailableError extends Error {
  readonly operation = VALUATION_HISTORY_OPERATION;
  constructor(
    readonly status: number,
    readonly origin: string
  ) {
    super(`Historical valuation: HTTP ${status}`);
    this.name = 'ValuationUnavailableError';
  }
}
export type ValuationState =
  | { state: 'ready' }
  | { state: 'unsupported'; operation: string; status: number; message: string }
  | { state: 'error'; message: string };

// Matches maxHistorySpan in services/launchpad/trading-charts/internal/httpapi/history.go.
const VALUATION_HISTORY_MAX_SPAN_SECONDS = 366 * 86400;

async function historicalValuationBars(
  candles: CanonicalCandle[],
  resolution: string,
  signal: AbortSignal,
  snapshotId?: string,
  valuationOrigin?: string,
  verifiedSupply?: CanonicalSupply
): Promise<Map<string, Bar>> {
  const result = new Map<string, Bar>();
  if (!candles.length) return result;
  // TVChart supplies the pool token's verified issuance. Launch supply is fixed,
  // so its value at every fill is known even before live stats or archive reads.
  if (verifiedSupply) {
    for (const candle of candles) {
      if (candle.close.baseAsset.decimals !== verifiedSupply.decimals)
        throw new Error('Historical supply decimals mismatch');
      result.set(
        `${candle.start}:${candle.revision}`,
        canonicalCandleToDisplayBar(candle, 'mcap', verifiedSupply)
      );
    }
    return result;
  }
  const end =
    Date.parse(candles[candles.length - 1].start) / 1000 + resolutionToSeconds(resolution);
  for (
    let from = Date.parse(candles[0].start) / 1000;
    from < end;
    from += VALUATION_HISTORY_MAX_SPAN_SECONDS
  ) {
    const to = Math.min(end, from + VALUATION_HISTORY_MAX_SPAN_SECONDS);
    const windowCandles = candles.filter((candle) => {
      const start = Date.parse(candle.start) / 1000;
      return start >= from && start < to;
    });
    if (!windowCandles.length) continue;
    const url = new URL(CHART_UDF_ROUTES.history, chartsOrigin(valuationOrigin));
    for (const [key, value] of Object.entries({
      symbol: candles[0].poolAddress,
      resolution,
      from: String(from),
      to: String(to),
      mode: 'total_supply_valuation',
    }))
      url.searchParams.set(key, value);
    const response = await fetch(url, {
      signal,
      headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
    });
    if (!response.ok) throw new ValuationUnavailableError(response.status, url.origin);
    const record = (value: unknown): Record<string, unknown> => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid historical valuation object');
      return Object.fromEntries(Object.entries(value));
    };
    const data = record(await response.json());
    if (
      data.s !== 'ok' ||
      data.valuationAvailable !== true ||
      data.valuationBasis !== 'total_supply_valuation' ||
      typeof data.snapshotId !== 'string' ||
      data.snapshotId.length === 0 ||
      (snapshotId !== undefined && data.snapshotId !== snapshotId) ||
      !Array.isArray(data.t) ||
      !Array.isArray(data.valuations) ||
      data.t.length !== windowCandles.length ||
      data.valuations.length !== windowCandles.length
    )
      throw new Error('Historical total supply valuation unavailable or snapshot changed');
    for (let index = 0; index < windowCandles.length; index++) {
      const candle = windowCandles[index];
      const valuation = record(data.valuations[index]);
      if (
        data.t[index] !== Date.parse(candle.start) / 1000 ||
        valuation.available !== true ||
        valuation.valuationBasis !== 'total_supply_valuation' ||
        !Array.isArray(valuation.supply) ||
        valuation.supply.length !== 4
      )
        throw new Error('Historical valuation identity mismatch');
      const supplyEntries = valuation.supply;
      const prices = [candle.open, candle.high, candle.low, candle.close];
      const values = prices.map((price, priceIndex) => {
        const source = record(supplyEntries[priceIndex]);
        if (
          typeof source.token !== 'string' ||
          source.token.toLowerCase() !== price.baseAsset.address?.toLowerCase() ||
          typeof source.decimals !== 'number' ||
          source.decimals !== price.baseAsset.decimals ||
          typeof source.totalSupplyRaw !== 'string' ||
          typeof source.supplySourceBlock !== 'string' ||
          source.supplySourceBlock !== price.source.position?.height ||
          typeof source.supplySourceHash !== 'string' ||
          source.supplySourceHash.toLowerCase() !==
            price.source.position?.blockHash.toLowerCase() ||
          source.alignment !== 'canonical_block_end' ||
          typeof source.valuationRevision !== 'string' ||
          !/^[0-9a-f]{64}$/.test(source.valuationRevision)
        )
          throw new Error('Historical supply provenance mismatch');
        return displayRatio(price.numerator, price.denominator, {
          raw: source.totalSupplyRaw,
          decimals: source.decimals,
        });
      });
      const bar = canonicalCandleToDisplayBar(candle, 'price');
      result.set(`${candle.start}:${candle.revision}`, {
        ...bar,
        open: values[0],
        high: values[1],
        low: values[2],
        close: values[3],
      });
    }
  }
  return result;
}

const tokenSupplyAbi = parseAbi([
  'function totalSupply() view returns (uint256)',
  'function decimals() view returns (uint8)',
]);

async function historicalDevelopmentValuationBars(
  candles: CanonicalCandle[],
  signal: AbortSignal
): Promise<Map<string, Bar>> {
  const client = getPublicClient(undefined, signal);
  if ((await client.getChainId()) !== 125)
    throw new Error('Historical valuation chain identity mismatch');
  const supplies = new Map<string, CanonicalSupply>();
  const result = new Map<string, Bar>();
  for (const candle of candles) {
    signal.throwIfAborted();
    const values: number[] = [];
    for (const price of [candle.open, candle.high, candle.low, candle.close]) {
      const position = price.source.position;
      const token = price.baseAsset.address;
      if (!position || !token || price.baseAsset.decimals === null)
        throw new Error('Historical supply source unavailable');
      const key = `${token.toLowerCase()}:${position.height}:${position.blockHash.toLowerCase()}`;
      let supply = supplies.get(key);
      if (!supply) {
        const blockNumber = BigInt(position.height);
        const block = await client.getBlock({ blockNumber });
        if (block.hash?.toLowerCase() !== position.blockHash.toLowerCase())
          throw new Error('Historical supply block hash mismatch');
        const [raw, decimals] = await Promise.all([
          client.readContract({
            address: token as Address,
            abi: tokenSupplyAbi,
            functionName: 'totalSupply',
            blockNumber,
          }),
          client.readContract({
            address: token as Address,
            abi: tokenSupplyAbi,
            functionName: 'decimals',
            blockNumber,
          }),
        ]);
        if (Number(decimals) !== price.baseAsset.decimals)
          throw new Error('Historical supply decimals mismatch');
        supply = { raw: raw.toString(), decimals: Number(decimals) };
        supplies.set(key, supply);
      }
      values.push(displayRatio(price.numerator, price.denominator, supply));
    }
    const bar = canonicalCandleToDisplayBar(candle);
    result.set(`${candle.start}:${candle.revision}`, {
      ...bar,
      open: values[0],
      high: values[1],
      low: values[2],
      close: values[3],
    });
  }
  return result;
}

export type ChartTableRow = {
  start: string;
  interval: string;
  revision: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volumeUsdl: string;
  volumeTokenRaw: string;
};
export type ConfirmedChartMarker = {
  id: string;
  time: number;
  candleStart: string;
  interval: string;
  side: 'buy' | 'sell';
  tokenAmountRaw: string;
  usdlAmountRaw: string;
  executionPrice: string;
  transactionHash: string;
  actor: string;
  actorBasis: string;
};
export type ChartAccessibleView = {
  rows: ChartTableRow[];
  markers: ConfirmedChartMarker[];
  annotationState: 'complete' | 'partial' | 'unavailable';
  annotationReason: string | null;
};
export type TradingViewChartMark = {
  id: string;
  time: number;
  color: { border: string; background: string };
  text: string;
  label: string;
  labelFontColor: string;
  minSize: number;
  borderWidth: number;
  hoveredBorderWidth: number;
  imageUrl?: string;
  showLabelWhenImageLoaded?: boolean;
};
export type ChartMarkDecoration = { name: string; label: string; imageUrl: string | null };
export type ChartMarkPalette = { buy: string; sell: string; label: string };
export type ChartMarkPresentation = {
  enabled: boolean;
  palette?: ChartMarkPalette;
  decorate?: (marker: ConfirmedChartMarker) => ChartMarkDecoration;
};
const defaultMarkPalette: ChartMarkPalette = launchpadMarkColors;

export function exactChartRatio(numerator: string, denominator: string): string {
  if (
    !/^(0|[1-9][0-9]*)$/.test(numerator) ||
    !/^[1-9][0-9]*$/.test(denominator) ||
    numerator.length > 1024 ||
    denominator.length > 1024
  )
    throw new Error('Invalid exact chart ratio');
  const n = BigInt(numerator),
    d = BigInt(denominator);
  const whole = n / d;
  let remainder = n % d;
  if (remainder === 0n) return whole.toString();
  let decimals = '';
  for (let digit = 0; digit < 160 && remainder !== 0n; digit++) {
    remainder *= 10n;
    decimals += (remainder / d).toString();
    remainder %= d;
  }
  return remainder === 0n ? `${whole}.${decimals}` : `${numerator}/${denominator}`;
}
/** One price list row; with `open` (the close before it) the row opens there, as the chart draws it. */
export function canonicalCandleTableRow(value: unknown, open?: ChartPriceRatio, spotWad?: string | null): ChartTableRow {
  const candle = decodeV2Contract('Candle', value);
  canonicalCandleToDisplayBar(candle);
  const price = (value: ChartPriceRatio) => exactChartRatio(value.numerator, value.denominator);
  const opening = open ?? candle.open;
  const close = spotWad ? { numerator: spotWad, denominator: '1000000000000000000' } : candle.close;
  const high = ratioBelow(candle.high, opening) ? opening : candle.high;
  const low = ratioBelow(opening, candle.low) ? opening : candle.low;
  return {
    start: candle.start,
    interval: candle.interval,
    revision: candle.revision,
    open: price(opening),
    high: price(ratioBelow(high, close) ? close : high),
    low: price(ratioBelow(close, low) ? close : low),
    close: price(close),
    volumeUsdl: exactChartRatio(candle.volumeUsdlRaw, '1000000'),
    volumeTokenRaw: candle.volumeTokenRaw,
  };
}
export function confirmedChartMarkers(
  candleValues: unknown[],
  tradeValues: unknown[]
): { markers: ConfirmedChartMarker[]; partial: boolean } {
  const candles = candleValues.map((value) => decodeV2Contract('Candle', value));
  const trades = tradeValues.map((value) => {
    if (
      value !== null &&
      typeof value === 'object' &&
      'status' in value &&
      value.status !== 'confirmed'
    )
      throw new Error('Unconfirmed trade cannot annotate a canonical candle');
    return decodeV2Contract('Trade', value);
  });
  const byId = new Map<string, V2ContractTypes['Trade']>();
  for (const trade of trades) {
    const previous = byId.get(trade.eventId);
    if (previous && canonicalChartContent(previous) !== canonicalChartContent(trade))
      throw new Error('Canonical fill identity conflict');
    byId.set(trade.eventId, trade);
  }
  const markers = new Map<string, ConfirmedChartMarker>();
  const joined = new Set<string>();
  let partial = false;
  for (const candle of candles) {
    canonicalCandleToDisplayBar(candle);
    const development = candle.seriesModelVersion === 'development-positioned-candles-v1';
    let candleMarkers = 0;
    for (const price of [candle.open, candle.high, candle.low, candle.close]) {
      const source = price.source;
      if (!source.sourceEventId || !source.position || (!development && !source.sourceReference)) {
        partial = true;
        continue;
      }
      const trade = byId.get(source.sourceEventId);
      if (!trade) {
        partial = true;
        continue;
      }
      if (
        trade.poolAddress.toLowerCase() !== candle.poolAddress.toLowerCase() ||
        canonicalChartContent(trade.position) !== canonicalChartContent(source.position) ||
        trade.inputDerivationQuality !== 'exact' ||
        trade.paidInputRaw === null
      ) {
        partial = true;
        continue;
      }
      const time = Date.parse(source.observedAt) / 1000;
      if (
        !Number.isSafeInteger(time) ||
        time < Date.parse(candle.start) / 1000 ||
        time >=
          Date.parse(candle.start) / 1000 +
            resolutionToSeconds(
              Object.keys(CHART_RESOLUTIONS).find(
                (key) => resolutionToWsTimeframe(key) === candle.interval
              )!
            )
      )
        throw new Error('Canonical marker timestamp outside candle');
      const id = `${candle.interval}:${trade.eventId}`;
      if (!markers.has(id)) candleMarkers++;
      const actor =
        trade.recipientAttribution === 'unavailable' || trade.recipient === null
          ? trade.sender
          : trade.recipient;
      const actorBasis =
        trade.recipientAttribution === 'unavailable' || trade.recipient === null
          ? 'event_sender'
          : trade.recipientAttribution;
      if (actorBasis !== 'event_sender' && trade.recipientEvidenceRefs.length === 0)
        throw new Error('Canonical marker actor evidence unavailable');
      markers.set(id, {
        id,
        time,
        candleStart: candle.start,
        interval: candle.interval,
        side: trade.side,
        tokenAmountRaw: trade.tokenAmountRaw,
        usdlAmountRaw: trade.usdlAmountRaw,
        executionPrice: exactChartRatio(price.numerator, price.denominator),
        transactionHash: trade.position.transactionHash,
        actor,
        actorBasis,
      });
      joined.add(trade.eventId);
    }
    if (BigInt(candleMarkers) < BigInt(candle.trades)) partial = true;
  }
  return {
    markers: [...markers.values()].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id)),
    partial: partial || joined.size < byId.size,
  };
}
export function tradingViewChartMark(
  marker: ConfirmedChartMarker,
  presentation: ChartMarkPresentation = { enabled: true }
): TradingViewChartMark {
  const palette = presentation.palette ?? defaultMarkPalette;
  const decoration = presentation.decorate?.(marker);
  const color = marker.side === 'buy' ? palette.buy : palette.sell;
  const label = decoration?.label.slice(0, 2) || (marker.side === 'buy' ? 'B' : 'S');
  const actor = decoration ? `${decoration.name} ${marker.actor}` : marker.actor;
  const mark: TradingViewChartMark = {
    id: marker.id,
    time: marker.time,
    color: { border: color, background: color },
    label,
    labelFontColor: palette.label,
    ...launchpadGeometry.marker,
    text: `${marker.side} · tokens (raw): ${marker.tokenAmountRaw} · USDL (raw): ${marker.usdlAmountRaw} · execution price: ${marker.executionPrice} · transaction: ${marker.transactionHash} · actor: ${actor} (${marker.actorBasis})`,
  };
  if (decoration?.imageUrl) {
    mark.imageUrl = decoration.imageUrl;
    mark.showLabelWhenImageLoaded = false;
  }
  return mark;
}

/**
 * `authority.apiOrigin` is core/api (canonical candles, trades); `authority.valuationOrigin`
 * is core/trading-charts, which serves every CHART_UDF_ROUTES document. Only UDF
 * documents need the page rewrite. Candle reads use the public data origin.
 */
export function createReplayUdfDatafeed(
  poolAddress: string,
  mode: ChartMode = 'price',
  onFreshness: (value: ChartFreshness) => void = () => {},
  supply?: CanonicalSupply,
  authority?: { apiOrigin: string; valuationOrigin: string },
  onView: (view: ChartAccessibleView) => void = () => {},
  onValuation: (state: ValuationState) => void = () => {},
  onMetadataError: (reason: string | null) => void = () => {},
  market?: ChartMarketSource,
  onHistoryRetry?: (deadline: number) => void,
  take?: ChartOpening['take']
) {
  let metadataError: string | null = null;
  let lastFreshness: ChartFreshness = {
    sourceObservedAt: null,
    lastReceivedAt: null,
    lastSourceHeight: null,
    connectionStatus: 'connecting',
    lagReason: null,
  };
  const emitFreshness = (value: ChartFreshness) => {
    lastFreshness = value;
    onFreshness(
      metadataError ? { ...value, connectionStatus: 'offline', lagReason: metadataError } : value
    );
  };
  const metadata = createChartMetadataFeed(
    poolAddress,
    mode,
    authority?.valuationOrigin,
    (reason) => {
      metadataError = reason;
      onMetadataError(reason);
      emitFreshness(lastFreshness);
    },
    take
  );
  let markPresentation: ChartMarkPresentation = { enabled: true };
  let markerInterval: string | undefined;
  const subscriptions = new Map<string, ReplayChartSubscription>();
  const historyRequests = new Set<AbortController>();
  const valuations = new Map<string, Bar>();
  const liveValuationRequests = new Map<string, Promise<void>>();
  let valuationError: unknown;
  let valuationResolution: string | undefined;
  const visibleCandles = new Map<string, CanonicalCandle>();
  // Candles read only as the predecessor of a history page: they give that page's first bar its
  // open and are never handed to the chart themselves.
  const anchors = new Map<string, CanonicalCandle>();
  // Interval -> start of the coin's first candle (no earlier candle exists).
  const seriesFirst = new Map<string, string>();
  const lifetime = new AbortController();
  let startingRead: Promise<void> | undefined;
  let starting: ChartStartingReference | null = null;
  const viewMerge = new CanonicalCandleRevisionMerge((key) => {
    const candle = visibleCandles.get(key);
    visibleCandles.delete(key);
    if (candle) {
      valuations.delete(`${candle.start}:${candle.revision}`);
      markers = markers.filter(
        (marker) => marker.candleStart !== candle.start || marker.interval !== candle.interval
      );
    }
  });
  let historyWatermark: V2ContractTypes['Watermark'] | null = null;
  let historyRevision: bigint | null = null;
  const liveWindows = new Map<string, { from: number; to: number }>();
  let historyError: unknown;
  let annotationGeneration = 0;
  let annotationRequest: AbortController | undefined;
  let annotationPending: Promise<void> | undefined;
  let annotationRetryTimer: ReturnType<typeof setTimeout> | undefined;
  let annotationRetryCount = 0;
  let annotationError: unknown;
  let annotationsStopped = false;
  let markers: ConfirmedChartMarker[] = [];
  let annotationState: ChartAccessibleView['annotationState'] = 'unavailable';
  let annotationReason: string | null = 'Confirmed fill annotations have not loaded';
  let publishedViewContent: string | undefined;
  const retryAnnotations = (error?: unknown) => {
    if (error !== undefined && !isTransientError(error)) return;
    if (annotationRetryCount >= 20 && error === undefined) return;
    annotationRetryCount++;
    annotationRetryTimer = setTimeout(
      () => {
        annotationRetryTimer = undefined;
        void reconcileMarkers(true);
      },
      Math.max(1000, marketRetryPace.delay(error) || 0)
    );
  };
  const candleIdentity = (candle: CanonicalCandle) =>
    `${candle.poolAddress.toLowerCase()}:${candle.interval}:${candle.start}`;
  const publishView = () => {
    if (disposed) return;
    const known = new Map(anchors);
    for (const [key, candle] of visibleCandles) known.set(key, candle);
    const series = [...known.entries()].sort(
      ([, a], [, b]) =>
        (a.interval < b.interval ? -1 : a.interval > b.interval ? 1 : 0) ||
        Date.parse(a.start) - Date.parse(b.start)
    );
    const rows: ChartTableRow[] = [];
    let previous: CanonicalCandle | undefined;
    for (const [key, candle] of series) {
      if (previous?.interval !== candle.interval) previous = undefined;
      if (visibleCandles.has(key))
        rows.push(
          canonicalCandleTableRow(
            candle,
            previous && !isMark(candle)
              ? previous.close
              : starting && seriesFirst.get(candle.interval) === candle.start
                ? starting.price
                : undefined,
            markedStats(candle)?.spotPriceWad
          )
        );
      previous = candle;
    }
    const view: ChartAccessibleView = {
      rows: rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
      markers: [...markers],
      annotationState,
      annotationReason,
    };
    const content = JSON.stringify(view);
    if (content === publishedViewContent) return;
    publishedViewContent = content;
    onView(view);
  };
  function retain(candle: CanonicalCandle, resolution: string, publish = true) {
    const decision = viewMerge.accept(candle, poolAddress, resolutionToWsTimeframe(resolution));
    if (decision === 'resync') throw new Error('Visible history revision conflict');
    const key = candleIdentity(candle);
    if (decision === 'apply') {
      annotationRetryCount = 0;
      const old = visibleCandles.get(key);
      visibleCandles.set(key, candle);
      publishChartMeasurement({
        kind: 'candle_state',
        received_utc_ns: chartMeasurementUtcNs(),
        topic: `market.candles.${poolAddress.toLowerCase()}.${candle.interval}`,
        payload: candle,
      });
      if (old) {
        markers = markers.filter(
          (marker) => marker.candleStart !== candle.start || marker.interval !== candle.interval
        );
        annotationState = 'partial';
        annotationReason = 'Historical correction requires confirmed marker reconciliation';
      }
      if (publish) publishView();
    }
    return visibleCandles.get(key) ?? candle;
  }
  function reconcileMarkers(refresh = false) {
    if (disposed || annotationsStopped) return Promise.resolve();
    const pending = readMarkers(refresh);
    annotationPending = pending;
    void pending.then(() => {
      if (annotationPending === pending) annotationPending = undefined;
    });
    return pending;
  }
  function fetchMarkerPage(cursor: string | undefined, abortSignal: AbortSignal) {
    const url = new URL(
      `/v2/pools/${encodeURIComponent(poolAddress)}/trades`,
      authority?.apiOrigin ?? dataApiUrl('/')
    );
    url.searchParams.set('limit', '50');
    if (cursor) url.searchParams.set('cursor', cursor);
    return marketRetryPace.read(
      marketResourceKey(url),
      async (signal) => {
        const response = await fetch(url, {
          signal,
          headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
        });
        if (!response.ok)
          throw Object.assign(new Error('Confirmed trade annotations unavailable'), {
            status: response.status,
            ...(await readRetryFields(response)),
          });
        const schemaVersion = response.headers.get('X-Schema-Version');
        if (schemaVersion !== null && schemaVersion !== '2')
          throw new Error('Confirmed trade schema negotiation failed');
        return decodeV2Contract('TradesResponse', await response.json());
      },
      abortSignal
    );
  }
  async function readMarkers(refresh: boolean) {
    if (annotationRetryTimer !== undefined) clearTimeout(annotationRetryTimer);
    annotationRetryTimer = undefined;
    annotationRequest?.abort();
    const controller = new AbortController();
    annotationRequest = controller;
    historyRequests.add(controller);
    const generation = ++annotationGeneration;
    try {
      const trades: V2ContractTypes['Trade'][] = [];
      let cursor: string | undefined;
      let revision: string | null | undefined;
      const seen = new Set<string>();
      for (let pageNumber = 0; pageNumber < 40; pageNumber++) {
        const page = market?.chartTrades
          ? await market.chartTrades(cursor ?? null, refresh)
          : await fetchMarkerPage(cursor, controller.signal);
        annotationError = undefined;
        controller.signal.throwIfAborted();
        if (
          page.quality === 'quarantined' ||
          page.quality === 'stale' ||
          !page.watermark ||
          page.watermark.integrity !== 'healthy' ||
          (revision !== undefined && revision !== page.revision)
        )
          throw new Error('Confirmed trade snapshot is unavailable or changed');
        revision = page.revision;
        for (const trade of page.data.items) {
          if (
            trade.poolAddress.toLowerCase() !== poolAddress.toLowerCase() ||
            BigInt(trade.position.height) > BigInt(page.watermark.height) ||
            (trade.position.height === page.watermark.height &&
              trade.position.blockHash.toLowerCase() !== page.watermark.blockHash.toLowerCase())
          )
            throw new Error('Confirmed trade watermark mismatch');
          trades.push(trade);
        }
        if (!page.nextCursor) {
          if (disposed || controller.signal.aborted || generation !== annotationGeneration) return;
          const joined = confirmedChartMarkers([...visibleCandles.values()], trades);
          markers = joined.markers;
          annotationState = joined.partial || page.quality !== 'complete' ? 'partial' : 'complete';
          annotationReason =
            annotationState === 'partial'
              ? 'Only fills with canonical timestamp and execution-price provenance are annotated'
              : null;
          publishView();
          const tradeIds = new Set(trades.map((trade) => trade.eventId));
          const missingVisibleTrade = [...visibleCandles.values()].some((candle) => {
            const sourceId = candle.close.source.sourceEventId;
            return typeof sourceId === 'string' && !tradeIds.has(sourceId);
          });
          if (missingVisibleTrade) retryAnnotations();
          else annotationRetryCount = 0;
          return;
        }
        if (seen.has(page.nextCursor)) throw new Error('Repeated confirmed trade cursor');
        seen.add(page.nextCursor);
        cursor = page.nextCursor;
      }
      throw new Error('Confirmed annotation window exceeds bounded replay');
    } catch (error) {
      if (!disposed && !controller.signal.aborted && generation === annotationGeneration) {
        annotationState = 'partial';
        annotationError = error;
        annotationsStopped = !isTransientError(error);
        annotationReason =
          error instanceof Error ? error.message : 'Confirmed annotations unavailable';
        publishView();
        retryAnnotations(error);
      }
    } finally {
      historyRequests.delete(controller);
      if (annotationRequest === controller) annotationRequest = undefined;
    }
  }
  let snapshotStats: V2ContractTypes['PoolStats'] | null = null;
  const previewLayer = new TradePreviewLayer();
  let previewWithdrawalTimer: ReturnType<typeof setTimeout> | undefined;
  function schedulePreviewWithdrawal(refresh: () => void) {
    if (previewWithdrawalTimer !== undefined) clearTimeout(previewWithdrawalTimer);
    const now = Date.now();
    const expiredAt = previewLayer.nextDue();
    if (expiredAt === undefined) {
      previewWithdrawalTimer = undefined;
      return;
    }
    previewWithdrawalTimer = setTimeout(() => {
      previewWithdrawalTimer = undefined;
      previewLayer.expire(Date.now());
      refresh();
      schedulePreviewWithdrawal(refresh);
    }, Math.max(0, expiredAt - now));
  }
  const currentStats = () => marketState?.stats ?? snapshotStats;
  let displayMode = mode;
  let displaySupply: CanonicalSupply | undefined;
  const currentQuote = () => chartQuote(currentStats(), mode);

  // The stats watermark may be a later trade in another pool. Match the actual
  // latest fill, never the last element of an arbitrary history page.
  function markedStats(candle: CanonicalCandle) {
    if (isMark(candle)) return null;
    const stats = currentStats();
    const source = candle.close.source;
    const position = source.position;
    if (!stats || !position || stats.poolAddress.toLowerCase() !== poolAddress.toLowerCase())
      return null;
    const latest = marketState?.rows?.[0];
    if (latest ? latest.eventId !== source.sourceEventId :
      historyWatermark?.height !== position.height || historyWatermark.blockHash !== position.blockHash)
      return null;
    if (latest && marketState?.fill?.row.position.transactionHash === position.transactionHash &&
        marketState.fill.row.position.logIndex === position.logIndex) return stats;
    if (BigInt(stats.watermark.height) < BigInt(position.height) ||
        (stats.watermark.height === position.height && stats.watermark.blockHash !== position.blockHash))
      return null;
    return stats;
  }

  function markClose(candle: CanonicalCandle, bar: Bar): Bar {
    const quote = chartQuote(markedStats(candle), displayMode);
    if (!quote) return bar;
    const close = quote.value;
    return { ...bar, close, high: Math.max(bar.high, close), low: Math.min(bar.low, close) };
  }

  const display = (candle: CanonicalCandle) => {
    if (displaySupply) {
      if (candle.close.baseAsset.decimals !== displaySupply.decimals)
        throw new Error('Historical supply decimals mismatch');
      return canonicalCandleToDisplayBar(candle, 'mcap', displaySupply);
    }
    return mode === 'price'
      ? canonicalCandleToDisplayBar(candle, 'price')
      : valuations.get(`${candle.start}:${candle.revision}`);
  };
  /** The newest candle the feed knows that starts before `start` in this interval (a drawn one wins a tie). */
  function knownBefore(interval: string, start: number): CanonicalCandle | undefined {
    let found: CanonicalCandle | undefined;
    let foundStart = -Infinity;
    for (const source of [visibleCandles, anchors])
      for (const candle of source.values()) {
        if (candle.interval !== interval) continue;
        const at = Date.parse(candle.start);
        if (at >= start || at <= foundStart) continue;
        found = candle;
        foundStart = at;
      }
    return found;
  }
  /** Where the bar of `candle` opens: the previous close, the coin's starting value, or (unknown) its own open. */
  function openingValue(candle: CanonicalCandle): number | undefined {
    const previous = isMark(candle) ? undefined : knownBefore(candle.interval, Date.parse(candle.start));
    if (previous) return display(previous)?.close;
    if (!starting || seriesFirst.get(candle.interval) !== candle.start) return undefined;
    const reference = displayMode === 'mcap' ? starting.valuation : starting.price;
    try {
      return displayRatio(reference.numerator, reference.denominator);
    } catch {
      return undefined;
    }
  }
  function displayBars(items: CanonicalCandle[]) {
    let previous: Bar | undefined;
    return items.map((candle) => {
      const bar = display(candle);
      if (!bar)
        throw new Error('Historical total supply valuation unavailable for candle revision');
      const open = previous && !isMark(candle) ? previous.close : openingValue(candle);
      previous = bar;
      return markClose(candle, continuousBar(bar, open));
    });
  }
  /** The bar handed to the chart for `candle`: it opens at the close of the candle before it. */
  function drawn(candle: CanonicalCandle): Bar | undefined {
    const bar = display(candle);
    return bar && markClose(candle, continuousBar(bar, openingValue(candle)));
  }

  function previewBars(sub: ReplayChartSubscription, baseOverride?: Bar): Bar[] {
    const latest = knownBefore(resolutionToWsTimeframe(sub.resolution), Infinity);
    if (!latest) return [];
    const interval = resolutionToWsTimeframe(sub.resolution);
    const base = baseOverride ?? drawn(latest);
    if (!base) return [];
    const value = (preview: Preview) => {
      try {
        const wad = BigInt(preview.priceWad);
        return displayMode === 'price' ? Number(wad) / 1e18
          : displaySupply ? displayRatio(preview.priceWad, '1000000000000000000', displaySupply) : undefined;
      } catch { return undefined; }
    };
    return previewLayer.bars(latest, base, interval, Date.now(), value);
  }

  function refreshPreview(sub: ReplayChartSubscription) {
    const latest = knownBefore(resolutionToWsTimeframe(sub.resolution), Infinity);
    const base = latest ? drawn(latest) : undefined;
    const bars = previewBars(sub, base);
    if (bars.length) {
      sub.previewBarTime = bars.at(-1)!.time;
      for (const bar of bars) if (bar.time >= sub.lastTime) emitBar(sub, bar, true, false);
      return;
    }
    if (sub.previewBarTime !== undefined) {
      const hadNewBucket = latest && sub.previewBarTime > Date.parse(latest.start);
      sub.previewBarTime = undefined;
      if (hadNewBucket) sub.reset();
      else if (base) emitBar(sub, base, true);
    }
  }
  function readStartingReference(origin: string | undefined): Promise<void> {
    if (startingRead) return startingRead;
    const detail = market?.chartDetail?.();
    if (detail?.reserves && detail.token && detail.quality !== 'quarantined' &&
        detail.watermark?.integrity !== 'quarantined') {
      starting = startingReference(detail.reserves.pool, detail.token, poolAddress);
      if (starting) return (startingRead = Promise.resolve());
    }
    startingRead = (async () => {
      try {
        const url = new URL(
          `/v2/pools/${encodeURIComponent(poolAddress.toLowerCase())}`,
          origin ?? dataApiUrl('/')
        );
        starting = await marketRetryPace.readChart(
          marketResourceKey(url, undefined, 'chart-start'),
          async (signal) => {
            const response = await fetch(url, {
              signal,
              headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
            });
            if (!response.ok)
              throw Object.assign(new Error('Chart starting price unavailable'), {
                status: response.status,
                ...(await readRetryFields(response)),
              });
            return chartStartingReference(await response.json(), poolAddress);
          },
          // Pool detail only improves the first open. Keep a slow lookup or
          // a shared retry delay from blocking a validated interval change.
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(800)]),
          marketResourcePaceKey(url),
          onHistoryRetry
        );
      } catch {
        starting = null;
      } finally {
        if (!starting) startingRead = undefined;
      }
    })();
    return startingRead;
  }

  function failedHistoryRead(reason: unknown) {
    return isTransientError(reason) || typeof (reason as { status?: unknown })?.status === 'number';
  }

  // A cursor binds the range and limit. Keep the retry size local to this
  // pagination walk, including the second page of a predecessor probe.
  function historyReader(
    resolution: string,
    from: number,
    to: number,
    signal: AbortSignal,
    origin: string | undefined,
    live = false,
    opening = false
  ) {
    let limit = CANDLE_PAGE_LIMIT;
    const start = new Date(from * 1000).toISOString();
    const end = new Date(to * 1000).toISOString();
    return async (cursor?: string) => {
      const read = () => fetchCanonicalCandlePage(
        poolAddress, resolution, start, end, limit, cursor, signal, origin,
        onHistoryRetry, opening ? take : undefined
      );
      // An empty chart already shares its recovery schedule with polling.
      if (live || (!cursor && !visibleCandles.size)) return read();
      try {
        return await read();
      } catch (reason) {
        signal.throwIfAborted();
        if (!isTransientError(reason) && (reason as { status?: number })?.status !== 503)
          throw reason;
        const delay = marketRetryPace.delay(reason) || 1000;
        onHistoryRetry?.(Date.now() + delay);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
          }, delay);
          const abort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          signal.addEventListener('abort', abort, { once: true });
        });
        signal.throwIfAborted();
        if (!cursor) limit = RETRY_PAGE_LIMIT;
        return read();
      }
    };
  }

  /**
   * Find the newest occupied page before `before` (seconds), or null when none exists.
   * Return its last candle for continuity or the start of the requested tail for countBack. The
   * candle route answers oldest first, so this reads the 50 intervals before the page (one read
   * in the usual case), then the whole earlier range, and halves that range only while it holds
   * more than two pages. Never bisect the empty time before the first returned candle.
   */
  async function readPredecessor(
    resolution: string,
    before: number,
    signal: AbortSignal,
    origin: string | undefined,
    count = 1,
    coveredFrom?: number
  ): Promise<CanonicalCandle | null> {
    if (before <= 0) return null;
    let reads = 0;
    const read = async (from: number, to: number) => {
      if (++reads > 40) throw new Error('Earlier candle search exceeded its bound');
      const fetchPage = historyReader(resolution, from, to, signal, origin);
      const page = await extendCandleProbe(await fetchPage(), fetchPage);
      signal.throwIfAborted();
      if (
        page.quality === 'stale' ||
        page.quality === 'quarantined' ||
        page.watermark?.integrity === 'quarantined'
      )
        throw new Error('Authoritative history is stale or quarantined');
      return {
        boundary: page.data.items[Math.max(0, page.data.items.length - count)],
        first: page.data.items[0],
        more: page.nextCursor !== null,
      };
    };
    // An opening page can already prove the entire near window empty.
    const near = Math.max(0, before - 50 * resolutionToSeconds(resolution));
    const recent = coveredFrom !== undefined && coveredFrom <= near
      ? { boundary: undefined, more: false }
      : await read(near, before);
    if (recent.boundary && !recent.more) return recent.boundary;
    let lo = near,
      hi = before;
    if (!recent.boundary) {
      if (near === 0) return null;
      const earlier = await read(0, near);
      if (!earlier.boundary) return null;
      if (!earlier.more) return earlier.boundary;
      // Pages are oldest first. Even a partial prefix proves everything
      // before it empty, often decades for a recently launched market.
      lo = Date.parse(earlier.first.start) / 1000;
      hi = near;
    }
    for (;;) {
      const mid = lo + Math.ceil((hi - lo) / 2);
      if (mid >= hi) throw new Error('Earlier candle search did not converge');
      const upper = await read(mid, hi);
      if (upper.boundary && !upper.more) return upper.boundary;
      if (upper.boundary) lo = Math.max(mid, Date.parse(upper.first.start) / 1000);
      else hi = mid;
    }
  }
  function selectResolution(resolution: string) {
    chartResolution(resolution);
    setMarkerInterval(resolution);
    if (valuationResolution === resolutionToWsTimeframe(resolution)) return;
    const changed = valuationResolution !== undefined;
    valuationResolution = resolutionToWsTimeframe(resolution);
    if (!changed) return;
    openingHistory = undefined;
    historyRequests.forEach((controller) => controller.abort());
    for (const [guid, sub] of subscriptions)
      if (resolutionToWsTimeframe(sub.resolution) !== valuationResolution) {
        close(sub);
        subscriptions.delete(guid);
      }
    liveValuationRequests.clear();
    valuations.clear();
    liveWindows.clear();
    visibleCandles.clear();
    anchors.clear();
    // Verified starts are keyed by interval. TradingView can restore a held
    // series without fetching it again, then ask for a page before its start.
    viewMerge.clear();
    markers = [];
    historyError = undefined;
    valuationError = undefined;
    historyWatermark = null;
    historyRevision = null;
    ++annotationGeneration;
    if (annotationRetryTimer !== undefined) clearTimeout(annotationRetryTimer);
    annotationRetryTimer = undefined;
    annotationState = 'unavailable';
    annotationReason = 'Confirmed fill annotations have not loaded';
    if (mode === 'mcap') onValuation({ state: 'ready' });
    emitFreshness({
      sourceObservedAt: null,
      lastReceivedAt: null,
      lastSourceHeight: null,
      connectionStatus: 'connecting',
      lagReason: null,
    });
    publishView();
  }
  async function readValuations(
    candles: CanonicalCandle[],
    resolution: string,
    signal: AbortSignal,
    snapshotId?: string
  ) {
    if (!candles.length) return;
    if (valuationError !== undefined) throw valuationError;
    try {
      const valued = !supply && candles.every(
        (candle) => candle.seriesModelVersion === 'development-positioned-candles-v1'
      )
        ? await historicalDevelopmentValuationBars(candles, signal)
        : await historicalValuationBars(
            candles,
            resolution,
            signal,
            snapshotId,
            authority?.valuationOrigin,
            supply
          );
      signal.throwIfAborted();
      if (disposed) return;
      if (valuations.size + valued.size > CHART_WINDOW_CANDLES) valuations.clear();
      valued.forEach((bar, key) => valuations.set(key, bar));
      if (valuationError === undefined) onValuation({ state: 'ready' });
    } catch (error) {
      if (!disposed && !signal.aborted && valuationError === undefined) {
        valuationError = error;
        if (error instanceof ValuationUnavailableError && unsupportedStatuses.has(error.status))
          onValuation({
            state: 'unsupported',
            operation: error.operation,
            status: error.status,
            message: reportUserFacingError(
              error,
              'Market cap history is not available yet',
              'chart valuation'
            ),
          });
        else
          onValuation({
            state: 'error',
            message: reportUserFacingError(
              error,
              "Market cap chart can't load right now",
              'chart valuation'
            ),
          });
      }
      throw error;
    }
  }
  function emitBar(sub: ReplayChartSubscription, bar: Bar, emit: boolean, applyPreview = true) {
    if (applyPreview && tradePreviewChartEnabled()) {
      const latest = knownBefore(resolutionToWsTimeframe(sub.resolution), Infinity);
      if (latest && Date.parse(latest.start) === bar.time) {
        const layered = previewBars(sub, bar);
        if (layered.length) {
          sub.previewBarTime = layered.at(-1)!.time;
          for (const previewBar of layered) {
            if (previewBar.time >= sub.lastTime) emitBar(sub, previewBar, emit, false);
          }
          return;
        }
      }
    }
    if (bar.time < sub.lastTime) {
      sub.reset();
      return;
    }
    sub.lastTime = bar.time;
    const key = barKey(bar);
    if (emit && key !== sub.lastBarKey && current(sub)) {
      sub.lastBarKey = key;
      sub.tick(bar);
    }
  }
  function readLiveValuation(sub: ReplayChartSubscription, candle: CanonicalCandle, emit: boolean) {
    if (valuationError !== undefined) return;
    const key = `${candle.start}:${candle.revision}`;
    let pending = liveValuationRequests.get(key);
    if (!pending) {
      const controller = new AbortController();
      historyRequests.add(controller);
      pending = readValuations([candle], sub.resolution, controller.signal).finally(() => {
        historyRequests.delete(controller);
        if (liveValuationRequests.get(key) === pending) liveValuationRequests.delete(key);
      });
      liveValuationRequests.set(key, pending);
    }
    const generation = sub.generation;
    void pending
      .then(() => {
        if (
          !current(sub) ||
          generation !== sub.generation ||
          visibleCandles.get(candleIdentity(candle))?.revision !== candle.revision
        )
          return;
        const bar = drawn(candle);
        if (bar) emitBar(sub, bar, emit);
      })
      .catch(() => {});
  }
  function resetAnnotations() {
    annotationRequest?.abort();
    ++annotationGeneration;
    if (annotationRetryTimer !== undefined) clearTimeout(annotationRetryTimer);
    annotationRetryTimer = undefined;
    annotationRetryCount = 0;
    annotationError = undefined;
    annotationsStopped = false;
  }
  function setMarkerInterval(resolution: string) {
    const interval = resolutionToWsTimeframe(resolution);
    if (markerInterval !== interval) resetAnnotations();
    markerInterval = interval;
  }
  let disposed = false;
  let serial = 0;
  const current = (sub: ReplayChartSubscription) =>
    !disposed && sub.alive && subscriptions.get(sub.guid) === sub;
  const notify = (
    sub: ReplayChartSubscription,
    state: ChartStreamState,
    reason: string | null = null
  ) => {
    if (!current(sub)) return;
    if (state !== 'live') clearLiveness(sub);
    sub.freshness = { ...sub.freshness, connectionStatus: state, lagReason: reason };
    emitFreshness({ ...sub.freshness });
    publishChartMeasurement({
      kind: 'replay_state',
      received_utc_ns: chartMeasurementUtcNs(),
      topic: `market.candles.${poolAddress.toLowerCase()}.${resolutionToWsTimeframe(sub.resolution)}`,
      generation: sub.generation,
      sequence: sub.sequence.toString(),
      replay_complete: sub.snapshotReady && !sub.replaying && sub.acknowledged,
      pending_bytes: sub.pendingBytes,
      state,
      reason,
    });
  };
  function observe(
    sub: ReplayChartSubscription,
    watermark: V2ContractTypes['Watermark'] | null,
    fromHistory = false
  ) {
    if (watermark === null || watermark.integrity !== 'healthy')
      throw new Error('Candle source watermark unavailable');
    const order = classifyChartWatermark(sub.watermark, watermark, fromHistory);
    if (order === 'conflict') throw new Error('Candle watermark regression');
    if (order === 'older') return;
    sub.watermark = watermark;
    sub.freshness = {
      ...sub.freshness,
      sourceObservedAt: watermark.observedAt,
      lastReceivedAt: Date.now(),
      lastSourceHeight: watermark.height,
    };
    emitFreshness({ ...sub.freshness });
  }
  function clearLiveness(sub: ReplayChartSubscription) {
    if (sub.livenessTimer !== undefined) clearTimeout(sub.livenessTimer);
    sub.livenessTimer = undefined;
  }
  function armLiveness(sub: ReplayChartSubscription) {
    clearLiveness(sub);
    if (
      !current(sub) ||
      sub.freshness.connectionStatus !== 'live' ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    )
      return;
    sub.livenessTimer = setTimeout(() => {
      sub.livenessTimer = undefined;
      if (
        current(sub) &&
        sub.freshness.connectionStatus === 'live' &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      ) {
        // Only the shared stream owns its socket. Aborting this member
        // would remove the candle from the next snapshot's topic union.
        if (market?.subscribeCandles) {
          notify(sub, 'degraded', 'Live updates are reconnecting');
          schedulePoll(sub, true);
        } else fail(sub, 'Live updates are reconnecting');
      }
    }, HEARTBEAT_LIVENESS_MS);
  }
  function receiveStreamFrame(sub: ReplayChartSubscription) {
    sub.freshness = { ...sub.freshness, lastReceivedAt: Date.now() };
    armLiveness(sub);
    emitFreshness({ ...sub.freshness });
  }
  function applyCandle(sub: ReplayChartSubscription, candle: CanonicalCandle, emit = true, refreshTrades = true) {
    const result = sub.merge.accept(candle, poolAddress, resolutionToWsTimeframe(sub.resolution));
    if (result === 'resync') throw new Error('Candle revision conflict or retention exhausted');
    if (result !== 'apply') return;
    if (firstMark(candle)) {
      seriesFirst.set(candle.interval, candle.start);
      if (!starting) {
        const generation = sub.generation;
        void readStartingReference(authority?.apiOrigin ?? dataApiUrl('/')).then(() => {
          if (!current(sub) || generation !== sub.generation || !starting) return;
          const latest = visibleCandles.get(candleIdentity(candle));
          if (!latest || latest.revision !== candle.revision) return;
          publishView();
          const updated = drawn(latest);
          if (updated) emitBar(sub, updated, emit);
        });
      }
    }
    // A new symbol listener can replay the same snapshot as the page.
    // Its annotations already belong to this revision, even if the page
    // query has since gone stale. Live events still refresh trades.
    const previous = visibleCandles.get(candleIdentity(candle));
    const retained = retain(candle, sub.resolution);
    const bar = drawn(retained);
    if (emit && (refreshTrades || previous !== retained)) void reconcileMarkers(refreshTrades);
    if (bar) emitBar(sub, bar, emit);
    else readLiveValuation(sub, retained, emit);
  }
  async function readHistory(
    resolution: string,
    from: number,
    to: number,
    controller: AbortController,
    live = false,
    opening = false
  ) {
    // Include the previous bucket on the opening page. Sparse markets can
    // still require the bounded search across an older gap.
    const lower = opening ? Math.max(0, from - resolutionToSeconds(resolution)) : from;
    const items: CanonicalCandle[] = [];
    const origin = authority?.apiOrigin ?? dataApiUrl('/');
    let cursor: string | undefined;
    let watermark: V2ContractTypes['Watermark'] | null = null;
    let snapshotId: string | undefined;
    let projectionRevision: string | null | undefined;
    const seen = new Set<string>();
    const read = historyReader(resolution, lower, to, controller.signal, origin, live, opening);
    let lastPage: OpeningPage | undefined;
    const maxPages = Math.ceil(CHART_WINDOW_CANDLES / RETRY_PAGE_LIMIT);
    for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
      let page: OpeningPage;
      try {
        page = await read(cursor);
      } catch (reason) {
        controller.signal.throwIfAborted();
        if (live || !lastPage || !items.length || !failedHistoryRead(reason)) throw reason;
        // A reset may already have a validated tail beyond this prefix.
        const last = Date.parse(items[items.length - 1].start);
        for (const candle of visibleCandles.values()) {
          const time = Date.parse(candle.start);
          if (candle.interval === items[0].interval && time > last && time < to * 1000) throw reason;
        }
        // Finalize the validated prefix using its own revision and watermark.
        page = { ...lastPage, data: { ...lastPage.data, items: [] }, nextCursor: null };
      }
      lastPage = page;
      controller.signal.throwIfAborted();
      if (snapshotId !== undefined && snapshotId !== page.data.snapshotId)
        throw new Error('History snapshot changed during pagination');
      if (projectionRevision !== undefined && projectionRevision !== page.revision)
        throw new Error('History projection changed during pagination');
      projectionRevision = page.revision;
      snapshotId = page.data.snapshotId;
      // core/api answers every canonical candle page with quality 'partial'
      // (rest/accounting_v2.go EncodeCachePage); only stale or quarantined
      // pages are refused.
      if (
        page.quality === 'stale' ||
        page.quality === 'quarantined' ||
        (page.watermark === null && page.data.items.length > 0) ||
        page.watermark?.integrity === 'quarantined'
      )
        throw new Error('Authoritative history is stale or quarantined');
      watermark = page.watermark;
      for (const candle of page.data.items) {
        if (items.length && Date.parse(candle.start) <= Date.parse(items[items.length - 1].start))
          throw new Error('History page overlap or ordering conflict');
        items.push(candle);
        if (items.length > CHART_WINDOW_CANDLES)
          throw new Error('History exceeds bounded chart window');
      }
      if (!page.nextCursor) {
        const anchor = opening && items.length && Date.parse(items[0].start) < from * 1000
          ? items.shift()
          : undefined;
        if (items.length === 0) {
          if (market?.getSnapshot().noTradesYet) void readStartingReference(origin);
          return { items, watermark, anchor };
        }
        const revision = page.revision === null ? null : BigInt(page.revision);
        if (historyRevision !== null && (revision === null || revision < historyRevision))
          throw new Error('History projection revision regression');
        if (
          historyWatermark &&
          (!watermark ||
            BigInt(watermark.height) < BigInt(historyWatermark.height) ||
            (watermark.height === historyWatermark.height &&
              watermark.blockHash !== historyWatermark.blockHash))
        )
          throw new Error('History watermark regression');
        // The first bar of the page opens at the close of the candle before it: read that one
        // candle with the page. A live read that already knows an earlier candle needs no read.
        const first = items[0];
        let predecessor: CanonicalCandle | null | undefined;
        if (isMark(first)) {
          if (firstMark(first)) predecessor = null;
        } else if (anchor) predecessor = anchor;
        else if (seriesFirst.get(first.interval) === first.start) predecessor = null;
        else if (!live || !knownBefore(first.interval, Date.parse(first.start))) {
          predecessor = await readPredecessor(
            resolution,
            Date.parse(first.start) / 1000,
            controller.signal,
            origin,
            1,
            opening ? lower : undefined
          );
          controller.signal.throwIfAborted();
        }
        if (predecessor === null) {
          await readStartingReference(origin);
          controller.signal.throwIfAborted();
        }
        if (mode === 'mcap') {
          try {
            await readValuations(
              predecessor ? [predecessor, ...items] : items,
              resolution,
              controller.signal,
              page.data.snapshotId
            );
          } catch (error) {
            if (!live || controller.signal.aborted) throw error;
          }
        }
        controller.signal.throwIfAborted();
        if (watermark) historyWatermark = watermark;
        if (revision !== null) historyRevision = revision;
        if (predecessor) {
          const key = candleIdentity(predecessor);
          anchors.delete(key);
          anchors.set(key, predecessor);
          if (anchors.size > CHART_WINDOW_CANDLES) anchors.delete(anchors.keys().next().value!);
        } else if (predecessor === null) seriesFirst.set(first.interval, first.start);
        const reconciled = items.map((candle) => retain(candle, resolution, false));
        publishView();
        void reconcileMarkers();
        return { items: reconciled, watermark, anchor };
      }
      if (seen.has(page.nextCursor)) throw new Error('Repeated history cursor');
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    throw new Error('History pagination capacity exceeded');
  }
  // The accessible request starts before the library is ready. Hand the
  // first library request the same promise once, never cache live/reset reads.
  let openingHistory: {
    resolution: string;
    from: number;
    to: number;
    promise: ReturnType<typeof readHistory>;
  } | undefined;

  function historyFor(
    resolution: string,
    period: { from: number; to: number; countBack?: number; accessible?: boolean; firstDataRequest?: boolean },
    controller: AbortController
  ) {
    const { from, to } = period;
    if (period.accessible) {
      const promise = readHistory(resolution, from, to, controller, false, true);
      openingHistory = { resolution, from, to, promise };
      void promise.catch(() => {
        if (openingHistory?.promise === promise) openingHistory = undefined;
      });
      return promise;
    }
    const opening = openingHistory;
    if (opening && period.firstDataRequest !== false) {
      openingHistory = undefined;
      // A countBack request already prepends older, disjoint windows below.
      if (opening.resolution === resolution && (from >= opening.from || period.countBack) &&
          to > opening.from && to <= opening.to) {
        return opening.promise.then(page => {
          // An empty short window says nothing about older trades. Read the
          // uncovered part rather than skipping it when countBack expands.
          if (from < opening.from && !page.items.length)
            return readHistory(resolution, from, opening.from, controller);
          const available = page.items.filter(candle => Date.parse(candle.start) < to * 1000);
          const inside = available.findIndex(candle => Date.parse(candle.start) >= from * 1000);
          const index = Math.max(0, Math.min(
            inside === -1 ? available.length : inside,
            available.length - (period.countBack ?? 0)
          ));
          return { ...page, items: available.slice(index), anchor: available[index - 1] ?? page.anchor };
        });
      }
    }
    return readHistory(resolution, from, to, controller);
  }

  async function readLiveHistory(sub: ReplayChartSubscription, controller: AbortController) {
    let now = Math.floor(Date.now() / 1000);
    for (const candle of visibleCandles.values()) {
      if (candle.interval === resolutionToWsTimeframe(sub.resolution))
        now = Math.max(now, Date.parse(candle.start) / 1000);
    }
    const window = liveWindows.get(sub.resolution) ?? {
      from: Math.max(0, now - resolutionToSeconds(sub.resolution) * 3),
      to: now + 60,
    };
    liveWindows.set(sub.resolution, window);
    try {
      const page = await readHistory(sub.resolution, window.from, window.to, controller, true);
      liveWindows.delete(sub.resolution);
      historyError = undefined;
      return page;
    } catch (error) {
      historyError = error;
      if (!isTransientError(error)) liveWindows.delete(sub.resolution);
      throw error;
    }
  }
  function drain(sub: ReplayChartSubscription) {
    if (sub.loading) return;
    const pending = sub.pending;
    sub.pending = [];
    sub.pendingBytes = 0;
    for (const event of pending) applyCandle(sub, event.payload);
  }
  function finishReplay(sub: ReplayChartSubscription) {
    if (!current(sub) || sub.loading || !sub.checkpoint) return;
    drain(sub);
    sub.cursor = sub.checkpoint;
    sub.checkpoint = null;
    sub.replaying = false;
    sub.retries = 0;
    if (sub.timer !== undefined) clearTimeout(sub.timer);
    sub.timer = undefined;
    notify(sub, 'live');
    armLiveness(sub);
  }
  function cancelReplay(sub: ReplayChartSubscription) {
    clearLiveness(sub);
    sub.operation?.abort();
    sub.operation = undefined;
    sub.connection?.close();
    sub.connection = undefined;
    if (sub.retryTimer !== undefined) clearTimeout(sub.retryTimer);
    sub.retryTimer = undefined;
  }
  function close(sub: ReplayChartSubscription) {
    if (!sub.alive) return;
    sub.alive = false;
    ++sub.generation;
    cancelReplay(sub);
    sub.requests.forEach((request) => request.abort());
    sub.requests.clear();
    if (sub.timer !== undefined) clearTimeout(sub.timer);
    sub.timer = undefined;
    sub.pending = [];
    sub.pendingBytes = 0;
  }
  function schedulePoll(sub: ReplayChartSubscription, immediate = false) {
    if (!current(sub) || sub.timer !== undefined || (typeof document !== 'undefined' && document.hidden)) return;
    const delay = Math.max(
      marketRetryPace.delay(historyError) || 0,
      immediate
        ? 0
        : Math.max(
            market?.subscribeCandles ? 1000 : 5000,
            Math.min(60000, (market?.subscribeCandles ? POLL_INTERVAL : 10000) * 2 ** Math.min(sub.failures, 3)) *
              (0.9 + Math.random() * 0.2)
          )
    );
    sub.timer = setTimeout(() => {
      sub.timer = undefined;
      void poll(sub);
    }, delay);
  }
  async function poll(sub: ReplayChartSubscription) {
    if (!current(sub)) return;
    if (sub.requests.size) {
      schedulePoll(sub);
      return;
    }
    const controller = new AbortController();
    sub.requests.add(controller);
    const generation = sub.generation;
    let startReplay = false;
    try {
      const page = await readLiveHistory(sub, controller);
      if (!current(sub) || generation !== sub.generation) return;
      if (sub.waitingForCandle && page.items.length > 0) {
        sub.waitingForCandle = false;
        startReplay = true;
      }
      for (const candle of page.items) applyCandle(sub, candle);
      sub.failures = 0;
      // An empty page for a pool with no fills carries no watermark; that is an empty series, not an outage.
      if (page.watermark !== null || page.items.length > 0) observe(sub, page.watermark, true);
      if (!sub.connection && sub.freshness.connectionStatus === 'offline')
        notify(sub, 'degraded', 'Live updates are paused');
    } catch (error) {
      if (current(sub) && !controller.signal.aborted && generation === sub.generation) {
        sub.failures++;
        notify(
          sub,
          'offline',
          reportUserFacingError(error, 'Live updates are paused', 'chart history updates')
        );
      }
    } finally {
      sub.requests.delete(controller);
      if (current(sub) && generation === sub.generation) {
        if (startReplay) void recover(sub, true);
        else if (sub.freshness.connectionStatus !== 'live') schedulePoll(sub);
      }
    }
  }
  function fail(sub: ReplayChartSubscription, reason: string) {
    if (!current(sub)) return;
    if (!sub.snapshotReady || sub.pending.length || sub.loading) sub.cursor = null;
    cancelReplay(sub);
    sub.replaying = true;
    sub.checkpoint = null;
    sub.pending = [];
    sub.pendingBytes = 0;
    notify(sub, 'resync_required', reason);
    notify(sub, 'replaying', reason);
    schedulePoll(sub, true);
    const delay = Math.min(30000, 1000 * 2 ** sub.retries);
    sub.retries = Math.min(sub.retries + 1, 5);
    sub.retryTimer = setTimeout(() => {
      sub.retryTimer = undefined;
      void recover(sub, false);
    }, delay);
  }
  async function recover(sub: ReplayChartSubscription, fresh: boolean) {
    if (!current(sub)) return;
    cancelReplay(sub);
    if (sub.timer !== undefined) clearTimeout(sub.timer);
    sub.timer = undefined;
    // Snapshot recovery owns live polls only. Aborting a pending getBars
    // here leaves the library waiting forever for its history callback.
    sub.requests.forEach((request) => {
      if (!historyRequests.has(request)) request.abort();
    });
    ++sub.generation;
    const marketState = market?.getSnapshot();
    if (marketState?.noTradesYet) {
      sub.waitingForCandle = true;
      sub.cursor = null;
      sub.snapshotReady = false;
    }
    if (marketState && !marketState.firstStateReady) {
      notify(sub, 'connecting');
      return;
    }
    if (market?.subscribeCandles && sub.waitingForCandle) {
      notify(sub, 'connecting');
      schedulePoll(sub, !marketState?.noTradesYet);
      return;
    }
    if (market?.subscribeCandles) {
      const topic = 'market.candles.' + poolAddress.toLowerCase() + '.' + resolutionToWsTimeframe(sub.resolution);
      const controller = new AbortController();
      sub.operation = controller;
      let needsCatchUp = false;
      const accept = (entry: V2ContractTypes['TopicSnapshot']['topics'][number], refreshTrades = true) => {
        if (!current(sub) || controller.signal.aborted || entry.topic !== topic) return;
        const candle = decodeV2Contract('Candle', entry.payload);
        if (entry.revision !== candle.revision) throw new Error('Chart snapshot revision mismatch');
        observe(sub, entry.watermark);
        applyCandle(sub, candle, true, refreshTrades);
        needsCatchUp = false;
      };
      const release = market.subscribeCandles({
        topics: [topic], signal: controller.signal,
        onSnapshot: snapshot => {
          needsCatchUp = true;
          snapshot.topics.forEach(entry => accept(entry, false));
        },
        onEvent: accept,
        onHeartbeat: () => {
          if (sub.freshness.connectionStatus !== 'live') notify(sub, 'live');
          receiveStreamFrame(sub);
        },
        onStatus: status => {
          if (status.state === 'live') {
            clearTimeout(sub.timer);
            sub.timer = undefined;
            notify(sub, 'live');
            receiveStreamFrame(sub);
            if (needsCatchUp) {
              needsCatchUp = false;
              schedulePoll(sub, true);
            }
          } else if (status.state === 'stale' || status.state === 'resync-required') {
            needsCatchUp = true;
            notify(sub, 'degraded', 'Live updates are reconnecting');
            schedulePoll(sub);
          }
        },
        onError: () => { notify(sub, 'degraded', 'Live updates are reconnecting'); schedulePoll(sub); },
      });
      controller.signal.addEventListener('abort', release, { once: true });
      return;
    }
    const binding = chartReplayBinding;
    if (!binding || binding.signal.aborted) {
      notify(sub, 'degraded', 'Live updates are paused');
      schedulePoll(sub, true);
      return;
    }
    const operation = new AbortController();
    sub.operation = operation;
    const generation = sub.generation;
    const valid = () => current(sub) && sub.generation === generation && !operation.signal.aborted;
    const abort = () => {
      if (valid()) {
        cancelReplay(sub);
        notify(sub, 'degraded', 'Live updates are paused');
        schedulePoll(sub, true);
      }
    };
    binding.signal.addEventListener('abort', abort, { once: true });
    operation.signal.addEventListener(
      'abort',
      () => binding.signal.removeEventListener('abort', abort),
      { once: true }
    );
    const topic = `market.candles.${poolAddress.toLowerCase()}.${resolutionToWsTimeframe(sub.resolution)}`;
    const subscriptionId = `chart-${generation}`;
    sub.acknowledged = false;
    sub.replaying = true;
    sub.checkpoint = null;
    sub.pending = [];
    sub.pendingBytes = 0;
    try {
      let firstHistory: Awaited<ReturnType<typeof readHistory>> | undefined;
      if (sub.waitingForCandle) {
        firstHistory = await readLiveHistory(sub, operation);
        if (!valid()) return;
        if (firstHistory.items.length === 0) {
          notify(sub, 'connecting');
          schedulePoll(sub);
          return;
        }
        sub.waitingForCandle = false;
      }
      if (fresh || sub.cursor === null) {
        sub.snapshotReady = false;
        notify(sub, 'snapshotting');
        const snapshot = decodeV2Contract(
          'TopicSnapshot',
          await binding.transport.snapshot([topic], operation.signal)
        );
        if (!valid()) return;
        if (snapshot.topics.length !== 1 || snapshot.topics[0].topic !== topic)
          throw new Error('Chart snapshot topic mismatch');
        const entry = snapshot.topics[0];
        const candle = decodeV2Contract('Candle', entry.payload);
        if (entry.revision !== candle.revision) throw new Error('Chart snapshot revision mismatch');
        sub.sequence = BigInt(entry.sequence);
        sub.cursor = snapshot.resumeCursor;
        sub.merge = new CanonicalCandleRevisionMerge();
        sub.lastTime = -1;
        const history = firstHistory ?? (await readLiveHistory(sub, operation));
        if (!valid()) return;
        for (const item of history.items) applyCandle(sub, item, false);
        if (history.items.length) {
          const last = drawn(history.items[history.items.length - 1]);
          if (last && current(sub)) {
            if (tradePreviewChartEnabled()) emitBar(sub, last, true);
            else {
              sub.lastBarKey = barKey(last);
              sub.tick(last);
            }
          }
        }
        applyCandle(sub, candle);
        observe(sub, entry.watermark);
        sub.snapshotReady = true;
      }
      notify(sub, 'replaying');
      const ticket = binding.transport.ticket
        ? decodeV2Contract(
            'StreamTicketIssueData',
            await binding.transport.ticket([topic], operation.signal)
          )
        : undefined;
      if (!valid()) return;
      const connection = await binding.transport.connect({
        signal: operation.signal,
        ticket,
        disconnected: () => {
          if (valid()) fail(sub, 'Live updates are reconnecting');
        },
        receive: (value) => {
          if (!valid()) return;
          const receivedUtcNs = typeof window === 'undefined' ? null : chartMeasurementUtcNs();
          try {
            if (value !== null && typeof value === 'object' && 'op' in value) {
              const control = decodeV2Contract('StreamControl', value);
              if (control.op === 'heartbeat' && control.subscriptionId === null) {
                receiveStreamFrame(sub);
                return;
              }
              if (control.subscriptionId !== subscriptionId)
                throw new Error('Unbound chart replay control');
              receiveStreamFrame(sub);
              if (control.op === 'subscribed') {
                sub.acknowledged = true;
                return;
              }
              if (control.op === 'checkpoint') {
                if (!sub.acknowledged || !control.cursor)
                  throw new Error('Replay checkpoint before acknowledgement');
                sub.checkpoint = control.cursor;
                finishReplay(sub);
                return;
              }
              if (
                [
                  'resnapshot_required',
                  'integrity_incident',
                  'subscription_closed',
                  'error',
                ].includes(control.op)
              ) {
                sub.cursor = null;
                throw new Error(control.code ?? control.op);
              }
              return;
            }
            const frameBytes = new TextEncoder().encode(canonicalChartContent(value)).byteLength;
            if (frameBytes > 256 * 1024) throw new Error('Chart delivery frame exceeds byte bound');
            const event = decodeV2Contract('CandleEvent', value);
            if (
              event.topic !== topic ||
              event.revision !== event.payload.revision ||
              event.watermark === null ||
              event.watermark.integrity !== 'healthy' ||
              BigInt(event.watermark.height) < BigInt(event.payload.lastPosition.height) ||
              (event.watermark.height === event.payload.lastPosition.height &&
                event.watermark.blockHash.toLowerCase() !==
                  event.payload.lastPosition.blockHash.toLowerCase())
            )
              throw new Error('Candle event scope mismatch');
            const next = BigInt(event.sequence);
            if (next <= sub.sequence) {
              const buffered = sub.pending.find((item) => item.sequence === event.sequence);
              if (buffered && canonicalChartContent(buffered) !== canonicalChartContent(event))
                throw new Error('Conflicting buffered replay sequence');
              const retained = visibleCandles.get(candleIdentity(event.payload));
              if (
                !buffered &&
                (!retained || BigInt(event.payload.revision) > BigInt(retained.revision))
              )
                throw new Error('Unexpected candle revision on old sequence');
              if (
                !buffered &&
                sub.merge.accept(
                  event.payload,
                  poolAddress,
                  resolutionToWsTimeframe(sub.resolution)
                ) === 'resync'
              )
                throw new Error('Conflicting replayed candle');
              receiveStreamFrame(sub);
              return;
            }
            if (
              next !== sub.sequence + 1n &&
              (!event.coalesced ||
                event.sourceSequenceFirst === null ||
                event.sourceSequenceLast === null ||
                BigInt(event.sourceSequenceFirst) !== sub.sequence + 1n ||
                BigInt(event.sourceSequenceLast) !== next)
            )
              throw new Error('Unresolved candle delivery gap');
            if (sub.pending.length >= 2048 || sub.pendingBytes + frameBytes > 256 * 1024)
              throw new Error('Chart replay buffer exceeded');
            if (sub.replaying || sub.loading) {
              sub.pending.push(event);
              sub.pendingBytes += frameBytes;
            } else applyCandle(sub, event.payload);
            sub.sequence = next;
            observe(sub, event.watermark);
            receiveStreamFrame(sub);
            if (receivedUtcNs !== null)
              publishChartMeasurement({
                kind: 'candle_delivery',
                received_utc_ns: receivedUtcNs,
                event,
                topic,
                sequence: event.sequence,
                revision: event.revision,
                source_event_id: event.payload.close.source.sourceEventId,
                generation,
              });
          } catch (error) {
            sub.cursor = null;
            fail(
              sub,
              reportUserFacingError(error, 'Live updates are reconnecting', 'chart live update')
            );
          }
        },
      });
      if (!valid()) {
        connection.close();
        return;
      }
      sub.connection = connection;
      connection.send(
        decodeV2Contract('Subscribe', {
          op: 'subscribe',
          subscriptionId,
          topics: [topic],
          afterCursor: sub.cursor,
        })
      );
    } catch (error) {
      if (valid())
        fail(
          sub,
          reportUserFacingError(error, 'Live updates are reconnecting', 'chart live updates')
        );
    }
  }
  const bindingChanged = () => {
    historyRequests.forEach((controller) => controller.abort());
    for (const sub of subscriptions.values()) {
      sub.cursor = null;
      sub.retries = 0;
      void recover(sub, true);
    }
  };
  let marketState = market?.getSnapshot();
  function refreshQuote() {
    for (const sub of subscriptions.values()) {
      const interval = resolutionToWsTimeframe(sub.resolution);
      const last = knownBefore(interval, Infinity);
      if (!last || isMark(last) || Date.parse(last.start) < sub.lastTime) continue;
      const bar = drawn(last);
      if (bar) emitBar(sub, bar, true);
    }
    if (visibleCandles.size) publishView();
  }
  const releaseMarket = market?.subscribe(() => {
    const next = market.getSnapshot();
    const changed =
      next.firstStateReady !== marketState?.firstStateReady ||
      next.noTradesYet !== marketState?.noTradesYet;
    const quoteChanged = next.stats !== marketState?.stats || next.rows?.[0] !== marketState?.rows?.[0];
    const newFill = next.fill && next.fill !== marketState?.fill;
    marketState = next;
    // A trade is a hint to read committed candles. It cannot establish the
    // bucket's high/low or the order of other fills in the same block.
    if (quoteChanged) refreshQuote();
    if (previewLayer.previews().length) for (const sub of subscriptions.values()) refreshPreview(sub);
    for (const sub of subscriptions.values()) {
      if (changed) void recover(sub, true);
      if (!changed && newFill && sub.waitingForCandle) {
        clearTimeout(sub.timer);
        sub.timer = undefined;
        schedulePoll(sub, true);
      }
    }
  });
  const sessionChanged = () => {
    resetAnnotations();
    bindingChanged();
    if (visibleCandles.size) void reconcileMarkers();
  };
  replayBindingListeners.add(sessionChanged);
  const visible = () => {
    if (document.visibilityState === 'hidden') {
      for (const sub of subscriptions.values()) {
        // CanonicalDataStream suspends the socket but retains the union.
        if (market?.subscribeCandles) clearLiveness(sub);
        else {
          cancelReplay(sub);
          notify(sub, 'replaying');
        }
        clearTimeout(sub.timer);
        sub.timer = undefined;
      }
    } else if (document.visibilityState === 'visible') {
      marketRetryPace.retryNow(historyError);
      marketRetryPace.retryNow(annotationError);
      if (!market?.subscribeCandles) bindingChanged();
      else for (const sub of subscriptions.values()) {
        if (sub.waitingForCandle) schedulePoll(sub, true);
      }
      if (visibleCandles.size) void reconcileMarkers();
    }
  };
  const online = () => bindingChanged();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
  if (typeof window !== 'undefined') window.addEventListener('online', online);
  return {
    resetVisibleHistory() {
      openingHistory = undefined;
      seriesFirst.clear();
      // A reconnect snapshot only carries the newest bucket.
      for (const sub of subscriptions.values()) sub.reset();
    },
    ...metadata,
    priceFormatter: chartFormatter(mode, currentQuote),
    formatterFor: (unit: ChartMode) => chartFormatter(unit, () => chartQuote(currentStats(), unit)),
    retarget(guid: string, tick: (bar: Bar) => void) {
      const sub = subscriptions.get(guid);
      if (sub) sub.tick = tick;
    },
    selectDisplay(unit: ChartMode, verified?: CanonicalSupply) {
      if (unit === 'mcap' && !verified) throw new Error('Market cap requires verified supply');
      displayMode = unit;
      displaySupply = unit === 'mcap' ? verified : undefined;
      for (const sub of subscriptions.values()) {
        sub.lastBarKey = '';
        refreshPreview(sub);
      }
    },
    canonicalWindow(resolution: string) {
      const interval = resolutionToWsTimeframe(resolution);
      return new Map([...visibleCandles].filter(([, candle]) => candle.interval === interval));
    },
    heldBars(held: Map<string, CanonicalCandle>, resolution: string, to: number) {
      const interval = resolutionToWsTimeframe(resolution);
      const latest = new Map(held);
      for (const [key, candle] of visibleCandles)
        if (candle.interval === interval) latest.set(key, candle);
      return displayBars([...latest.values()]
        .filter(candle => candle.interval === interval && Date.parse(candle.start) < to * 1000)
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
    },
    setSnapshotStats(stats: V2ContractTypes['PoolStats'] | null) {
      snapshotStats = stats;
      if (!marketState?.stats) refreshQuote();
    },
    setTradePreviews(previews: readonly Preview[]) {
      if (!tradePreviewChartEnabled()) return;
      const next = previews.slice(0, 1024);
      const now = Date.now();
      if (previewLayer.previews(now).length === 0 && next.length === 0) return;
      previewLayer.set(next, now);
      schedulePreviewWithdrawal(() => { for (const sub of subscriptions.values()) refreshPreview(sub); });
      for (const sub of subscriptions.values()) refreshPreview(sub);
    },
    onReady: (callback: (config: Record<string, unknown>) => void) =>
      metadata.onReady((config) => callback({ ...config, supports_marks: true })),
    getBars: (
      _symbol: unknown,
      resolution: string,
      period: { from: number; to: number; countBack?: number; firstDataRequest?: boolean; accessible?: boolean },
      result: (bars: Bar[], meta: { noData?: boolean; nextTime?: number }) => void,
      error: (message: string) => void
    ) => {
      if (disposed) return;
      try {
        chartResolution(resolution);
        if (
          !Number.isSafeInteger(period.from) ||
          !Number.isSafeInteger(period.to) ||
          period.from < 0 ||
          period.to <= period.from ||
          (period.countBack !== undefined &&
            (!Number.isSafeInteger(period.countBack) ||
              period.countBack < 1 ||
              period.countBack > CHART_WINDOW_CANDLES))
        )
          throw new Error('Invalid chart history window');
      } catch (reason) {
        error(reportUserFacingError(reason, "Chart can't load right now", 'chart history range'));
        return;
      }
      selectResolution(resolution);
      // The library asks for another page after a short first response.
      // A verified series start already establishes that this range is empty.
      const first = seriesFirst.get(resolutionToWsTimeframe(resolution));
      if (first && period.firstDataRequest === false && period.to * 1000 <= Date.parse(first)) {
        queueMicrotask(() => {
          if (!disposed && valuationResolution === resolutionToWsTimeframe(resolution))
            result([], { noData: true });
        });
        return;
      }
      const controller = new AbortController();
      historyRequests.add(controller);
      const owners = [...subscriptions.values()].filter((sub) => sub.resolution === resolution);
      owners.forEach((sub) => {
        sub.loading++;
        sub.requests.add(controller);
      });
      void historyFor(resolution, period, controller)
        .then(async (page) => {
          if (disposed || controller.signal.aborted) return;
          // countBack counts occupied buckets. Jump across idle stretches and
          // prepend disjoint ranges, including on resetData and scroll requests.
          const { seconds } = chartResolution(resolution);
          const count = period.countBack ?? 0;
          const origin = authority?.apiOrigin ?? dataApiUrl('/');
          if (!count && !page.items.length) {
            // A range-only caller needs a pointer across a gap, not out-of-range bars.
            const prior = page.anchor ?? await readPredecessor(resolution, period.from, controller.signal, origin);
            if (disposed || controller.signal.aborted) return;
            historyError = undefined;
            result([], prior ? { noData: false, nextTime: Date.parse(prior.start) } : { noData: true });
            return;
          }
          try {
            while (page.items.length < count) {
              const first = page.items[0];
              if (first && seriesFirst.get(first.interval) === first.start) break;
              const before = first ? Date.parse(first.start) / 1000 : period.from;
              const remaining = count - page.items.length;
              const boundary = await readPredecessor(
                resolution, before, controller.signal, origin, remaining
              );
              if (!boundary) break;
              const start = Date.parse(boundary.start) / 1000;
              // Include at least the remaining number of slots on dense series.
              const from = Math.max(0, Math.min(start, before - remaining * seconds));
              const older = await readHistory(resolution, from, before, controller);
              controller.signal.throwIfAborted();
              if (!older.items.length || Date.parse(older.items.at(-1)!.start) >= before * 1000)
                throw new Error('Earlier candle window did not advance');
              page.items.unshift(...older.items);
            }
          } catch (reason) {
            controller.signal.throwIfAborted();
            // countBack is a target. A failed older window must not discard
            // the newer windows already accepted for this request.
            if (!page.items.length || !failedHistoryRead(reason)) throw reason;
          }
          if (disposed || controller.signal.aborted) return;
          historyError = undefined;
          const bars = displayBars(page.items);
          for (const sub of owners)
            if (current(sub)) {
              for (const candle of page.items) applyCandle(sub, candle, false);
            }
          result(bars, { noData: bars.length === 0 });
        })
        .catch((reason) => {
          if (!disposed && !controller.signal.aborted) {
            historyError = reason;
            if (!failedHistoryRead(reason)) {
              error(reportUserFacingError(reason, "Chart can't load right now", 'chart history'));
              return;
            }
            // A reset can fail on its first page. Reuse only previously
            // accepted candles in this interval and half-open window.
            const interval = resolutionToWsTimeframe(resolution);
            const known = [...visibleCandles.values()].filter(candle => {
              const time = Date.parse(candle.start) / 1000;
              return candle.interval === interval && time >= period.from && time < period.to;
            }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
            if (known.length && known.every(candle => display(candle))) {
              result(displayBars(known), { noData: false });
              return;
            }
            // The library pads a short countBack result with another, disjoint
            // request. Failing that callback clears even the newer bars. End
            // this read without marking a permanent beginning of the series.
            if ([...visibleCandles.values()].some(candle =>
              candle.interval === interval && Date.parse(candle.start) >= period.to * 1000
            )) {
              result([], { noData: true });
              return;
            }
            error(reportUserFacingError(reason, "Chart can't load right now", 'chart history'));
          }
        })
        .finally(() => {
          historyRequests.delete(controller);
          for (const sub of owners) {
            sub.requests.delete(controller);
            sub.loading--;
            if (current(sub)) {
              try {
                if (sub.checkpoint) finishReplay(sub);
                else if (!sub.replaying) drain(sub);
              } catch (reason) {
                sub.cursor = null;
                fail(
                  sub,
                  reportUserFacingError(
                    reason,
                    'Live updates are reconnecting',
                    'chart history merge'
                  )
                );
              }
            }
          }
        });
    },
    subscribeBars: (
      _symbol: unknown,
      resolution: string,
      tick: (bar: Bar) => void,
      guid: string,
      reset: () => void = () => {}
    ) => {
      if (disposed) return;
      selectResolution(resolution);
      const old = subscriptions.get(guid);
      if (old) close(old);
      const sub: ReplayChartSubscription = {
        guid,
        resolution,
        tick,
        reset,
        alive: true,
        generation: ++serial,
        requests: new Set(),
        merge: new CanonicalCandleRevisionMerge(),
        cursor: null,
        sequence: 0n,
        watermark: null,
        pending: [],
        pendingBytes: 0,
        acknowledged: false,
        replaying: true,
        loading: 0,
        checkpoint: null,
        snapshotReady: false,
        waitingForCandle: market?.getSnapshot().noTradesYet ?? false,
        failures: 0,
        retries: 0,
        lastTime: -1,
        lastBarKey: '',
        freshness: {
          sourceObservedAt: null,
          lastReceivedAt: null,
          lastSourceHeight: null,
          connectionStatus: 'connecting',
          lagReason: null,
        },
      };
      // TradingView subscribes after getBars. A catch-up read can overlap
      // that history, but realtime ticks may only replace the tail or append.
      const interval = resolutionToWsTimeframe(resolution);
      const tail = knownBefore(interval, Infinity);
      if (tail && isMark(tail)) {
        sub.lastTime = Date.parse(tail.start);
        for (const candle of visibleCandles.values()) {
          if (candle.interval === interval && candle.start !== tail.start)
            sub.merge.accept(candle, poolAddress, interval);
        }
      }
      subscriptions.set(guid, sub);
      refreshPreview(sub);
      void recover(sub, true);
    },
    unsubscribeBars: (guid: string) => {
      const sub = subscriptions.get(guid);
      if (sub) {
        close(sub);
        subscriptions.delete(guid);
      }
    },
    getMarks: (
      _symbol: unknown,
      from: number,
      to: number,
      callback: (marks: TradingViewChartMark[]) => void
    ) => {
      if (disposed) return;
      if (!markPresentation.enabled) {
        callback([]);
        return;
      }
      const answer = () => {
        if (disposed) return;
        const pending = annotationPending;
        if (pending) {
          void pending.then(answer);
          return;
        }
        callback(
          markPresentation.enabled
            ? markers
                .filter(
                  (marker) =>
                    marker.interval === markerInterval && marker.time >= from && marker.time <= to
                )
                .map((marker) => tradingViewChartMark(marker, markPresentation))
            : []
        );
      };
      answer();
    },
    setMarkPresentation: (presentation: ChartMarkPresentation) => {
      const enabled = !markPresentation.enabled && presentation.enabled;
      markPresentation = presentation;
      if (enabled && visibleCandles.size) void reconcileMarkers();
    },
    markPresentation: () => markPresentation,
    selectResolution,
    retry: () => {
      valuationError = undefined;
      marketRetryPace.retryNow(historyError);
      marketRetryPace.retryNow(annotationError);
      metadata.retry();
      bindingChanged();
      if (visibleCandles.size) void reconcileMarkers();
    },
    resumeFromCursor: (guid: string, cursor: string) => {
      const sub = subscriptions.get(guid);
      if (!sub || !current(sub) || !sub.snapshotReady)
        throw new Error('Existing authoritative chart snapshot required');
      sub.cursor = decodeV2Contract('OpaqueResumeCursor', cursor);
      sub.retries = 0;
      void recover(sub, false);
    },
    replayStatus: () =>
      [...subscriptions.values()].map((sub) => ({
        guid: sub.guid,
        generation: sub.generation,
        replayComplete: sub.snapshotReady && !sub.replaying && sub.acknowledged,
        pending: sub.pending.length,
        pendingBytes: sub.pendingBytes,
        sequence: sub.sequence.toString(),
        freshness: { ...sub.freshness },
      })),
    resourceCounts: () => ({
      subscriptions: subscriptions.size,
      requests:
        metadata.requestCount() +
        historyRequests.size +
        [...subscriptions.values()].reduce((count, sub) => count + sub.requests.size, 0),
      sockets: [...subscriptions.values()].filter((sub) => sub.connection !== undefined).length,
      timers: [...subscriptions.values()].reduce(
        (count, sub) =>
          count +
          [sub.timer, sub.retryTimer, sub.livenessTimer].filter((timer) => timer !== undefined)
            .length,
        0
      ),
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (previewWithdrawalTimer !== undefined) clearTimeout(previewWithdrawalTimer);
      lifetime.abort();
      historyRequests.forEach((controller) => controller.abort());
      historyRequests.clear();
      for (const sub of subscriptions.values()) close(sub);
      subscriptions.clear();
      replayBindingListeners.delete(sessionChanged);
      releaseMarket?.();
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', visible);
      if (typeof window !== 'undefined') window.removeEventListener('online', online);
      annotationRequest?.abort();
      ++annotationGeneration;
      if (annotationRetryTimer !== undefined) clearTimeout(annotationRetryTimer);
      visibleCandles.clear();
      anchors.clear();
      seriesFirst.clear();
      viewMerge.clear();
      markers = [];
      valuations.clear();
      liveValuationRequests.clear();
      metadata.dispose();
    },
  };
}
