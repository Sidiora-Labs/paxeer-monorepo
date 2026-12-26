import {
  observePrices,
  hasStaleReadings,
  PAUSE_CONFIRM_MS,
  type PriceVerdict,
} from "./marketPause";
import { MARKET_DATA_URL } from "./core/feeds";
import { fetchJsonWithPolicy } from "./core/net/fetch";
import {
  receiveMarkWindows,
  validMark,
  withMarkOpen,
} from "./core/perps/markWindow";
import { priceWindowChange } from "./core/perps/priceWindow";
import {
  marketFundingHourly,
  type MarketSnapshot,
} from "./hooks/perps/useMarketsStream";

export interface FeedTicker extends PriceVerdict {
  paxeerSymbol: string;
  symbol: string;
  mark_price: number | null;
  index_price: number | null;
  price_24h: number | null;
  mark_price_24h?: number | null;
  open_interest: number | null;
  last_funding_rate: number | null;
  last_funding_rate_hourly: string | null;
  updated_at: number | null;
  "24h_open": number | null;
  "24h_close": number | null;
  "24h_high": number | null;
  "24h_low": number | null;
  "24h_amount": number;
  "24h_volume": number;
}
export type FeedMarket = Omit<
  MarketSnapshot,
  "volume_7d" | "volume_30d" | "trades_count"
>;

export function normalizeFeedMarkets(
  rows: FeedTicker[],
  receivedAt = Date.now(),
): FeedMarket[] {
  return rows.flatMap((row) => {
    if (
      row.mark_price === null ||
      !Number.isFinite(row.mark_price) ||
      row.mark_price <= 0
    )
      return [];
    // Only ticker replies use price_24h for the previous mark.
    const open = validMark(row.mark_price_24h) ?? validMark(row.price_24h);
    const hourly = marketFundingHourly(
      row.paxeerSymbol,
      "last_funding_rate_hourly",
      row.last_funding_rate_hourly,
    );
    return [
      {
        symbol: row.paxeerSymbol,
        symbol_full: row.symbol,
        price: row.mark_price,
        mark_price: row.mark_price,
        last_price: row["24h_close"],
        index_price: row.index_price,
        price_updated_at: receivedAt,
        last_updated: row.updated_at ?? null,
        mark_price_24h: open,
        change_24h: priceWindowChange(row.mark_price, open),
        volume_24h: row["24h_volume"],
        reported_volume_24h: row["24h_volume"],
        open_interest: row.open_interest ?? 0,
        reported_open_interest: row.open_interest ?? 0,
        funding_8h: hourly === null ? null : hourly * 8n,
        perp_funding_rate: hourly,
        last_funding_rate_hourly: hourly,
        perp_next_funding_ms: null,
        price_24h:
          row.price_24h != null && row.price_24h > 0 ? row.price_24h : 0,
        high_24h: row["24h_high"],
        low_24h: row["24h_low"],
        amount_24h: row["24h_amount"],
      },
    ];
  });
}

export function receiveFeedMarkets(
  rows: FeedTicker[],
  receivedAt = Date.now(),
) {
  receiveMarkWindows(rows, "ticker");
  return normalizeFeedMarkets(rows, receivedAt).map((row) => withMarkOpen(row));
}

let pending: Promise<FeedMarket[]> | null = null;
let cached: { rows: FeedMarket[]; receivedAt: number } | null = null;
export function hasAuthenticatedFeedMarketRead(): boolean {
  // This reports only an in-flight bootstrap. A completed read is a fallback
  // value, never a reason to disable the normal reactive query.
  return pending !== null;
}

export function getAuthenticatedFeedMarket(
  symbol: string,
): FeedMarket | undefined {
  if (!cached || Date.now() - cached.receivedAt >= 15_000) return undefined;
  const requested = symbol.toUpperCase();
  const match = cached.rows.find(
    (row) =>
      row.symbol_full.toUpperCase() === requested ||
      row.symbol.toUpperCase() ===
        requested.replace(/^PERP_/, "").replace(/_USDC$/, ""),
  );
  return match && withMarkOpen(match);
}
export function readAuthenticatedFeedMarkets(): Promise<FeedMarket[]> {
  // Keep the bootstrap answer available while the workspace chunk finishes
  // mounting. The stream remains authoritative once it is connected.
  // A cached answer cannot confirm or clear a stale verdict.
  const cacheMs = hasStaleReadings() ? PAUSE_CONFIRM_MS : 15_000;
  if (cached && Date.now() - cached.receivedAt < cacheMs)
    return Promise.resolve(cached.rows.map((row) => withMarkOpen(row)));
  if (!pending) {
    const request = fetchJsonWithPolicy<{
      success: boolean;
      data: FeedTicker[];
    }>(`${MARKET_DATA_URL}/tickers`)
      .then((body) => {
        if (!body.success || !Array.isArray(body.data))
          throw new Error("Ticker feed unavailable");
        const receivedAt = Date.now();
        observePrices(body.data);
        const rows = receiveFeedMarkets(body.data, receivedAt);
        cached = { rows, receivedAt };
        return rows;
      })
      .finally(() => {
        pending = null;
      });
    pending = request;
  }
  return pending ?? Promise.reject(new Error("Ticker feed unavailable"));
}
