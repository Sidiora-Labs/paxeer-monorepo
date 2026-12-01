import {
  fetchPaxHistory,
  fetchSidCandles,
  fetchCrossverseHistory,
  fetchSidioraCandles,
  type OhlcCandle,
} from '../api';
import { BlockscoutApiError, getBlockscoutClient } from '../data/client';
import { TIME_PERIODS, type TimePeriod } from '../queries/tokenDetail';
import { marketIdentity, positiveDecimal, type MarketReadOptions } from './token';

export interface DailyPricePoint {
  timestamp: number;
  close: number;
}

type SeriesSource = 'market' | 'sidiora' | 'explorer_daily';
export type TokenSeries =
  | { state: 'ok'; source: 'market' | 'sidiora'; points: OhlcCandle[] }
  | { state: 'ok'; source: 'explorer_daily'; points: DailyPricePoint[] }
  | { state: 'empty'; source: SeriesSource; points: [] }
  | { state: 'failed'; source: SeriesSource; code: string }
  | { state: 'unsupported'; source: 'none' };

interface DailyMarketChart {
  chart_data: { date: string; closing_price: string | null }[];
}

function failureCode(error: unknown): string {
  if (error instanceof BlockscoutApiError) return `HTTP_${error.status}`;
  if (error instanceof TypeError && error.message === 'Invalid chart response')
    return 'INVALID_SERIES_RESPONSE';
  if (error instanceof Error) {
    const status = /API (\d{3})$/.exec(error.message);
    if (status) return `HTTP_${status[1]}`;
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'READ_TIMEOUT';
  }
  return 'SERIES_READ_FAILED';
}

function assertCandles(points: OhlcCandle[]): void {
  if (
    !Array.isArray(points) ||
    points.some((point) =>
      [point.timestamp, point.open, point.high, point.low, point.close, point.volume].some(
        (value) => typeof value !== 'number' || !Number.isFinite(value)
      )
    )
  )
    throw new TypeError('Invalid chart response');
}

async function readDailySeries(
  period: TimePeriod,
  options: MarketReadOptions
): Promise<TokenSeries> {
  const data = await getBlockscoutClient().get<DailyMarketChart>(
    '/v2/stats/charts/market',
    undefined,
    options
  );
  if (!Array.isArray(data.chart_data)) throw new TypeError('Invalid chart response');
  const points: DailyPricePoint[] = [];
  const days = period === '1W' ? 7 : period === '1M' ? 30 : null;
  const since = days === null ? -Infinity : Date.now() - days * 86_400_000;
  for (const item of data.chart_data) {
    if (item.closing_price === null) continue;
    const price = positiveDecimal(item.closing_price);
    const timestamp = Date.parse(item.date);
    const close = Number(price);
    if (price === null || !Number.isFinite(timestamp) || !Number.isFinite(close) || close <= 0)
      throw new TypeError('Invalid chart response');
    if (timestamp >= since) points.push({ timestamp, close });
  }
  points.sort((a, b) => a.timestamp - b.timestamp);
  return points.length
    ? { state: 'ok', source: 'explorer_daily', points }
    : { state: 'empty', source: 'explorer_daily', points: [] };
}

export async function readTokenSeries(
  tokenId: string,
  period: TimePeriod,
  options: MarketReadOptions = {}
): Promise<TokenSeries> {
  const identity = marketIdentity(tokenId, options);
  const cfg = TIME_PERIODS.find((entry) => entry.id === period);
  if (!cfg) throw new TypeError('Unknown chart period');
  const source =
    identity.nativeSymbol || identity.isSid || identity.crossverse
      ? 'market'
      : options.poolAddress
        ? 'sidiora'
        : null;
  if (!source) return { state: 'unsupported', source: 'none' };
  try {
    const response = identity.nativeSymbol
      ? await fetchPaxHistory(identity.nativeSymbol, cfg.paxRes, cfg.paxCount)
      : identity.isSid
        ? await fetchSidCandles(cfg.resolution, cfg.countback)
        : identity.crossverse
          ? await fetchCrossverseHistory(identity.crossverse, cfg.paxRes, cfg.paxCount)
          : await fetchSidioraCandles(options.poolAddress!, cfg.resolution, cfg.countback);
    assertCandles(response.ohlc);
    return response.ohlc.length
      ? { state: 'ok', source, points: response.ohlc }
      : { state: 'empty', source, points: [] };
  } catch (error) {
    if (identity.nativeSymbol && ['1W', '1M', 'ALL'].includes(period)) {
      try {
        return await readDailySeries(period, { ...options, chainId: identity.chainId });
      } catch (dailyError) {
        return { state: 'failed', source: 'explorer_daily', code: failureCode(dailyError) };
      }
    }
    return { state: 'failed', source, code: failureCode(error) };
  }
}
