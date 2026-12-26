"use client";
import { observePrices } from "../../marketPause";
import { useMemo } from "react";
import { usePriceFreshness, isPriceFresh } from "./usePriceFreshness";
import { MARKET_DATA_URL } from "@paxeer-network/paxeer-backend/core/feeds";
import { fetchJsonWithPolicy } from "@paxeer-network/paxeer-backend/core/net/fetch";
import { useMarketsFrame, type MarketSnapshot } from "./useMarketsStream";
import {
  normalizeFeedMarkets,
  receiveFeedMarkets,
  type FeedMarket,
  type FeedTicker,
} from "../../nativeFeedMarkets";

export interface TickerEntry {
  symbol: string; // "PERP_BTC_USDC"
  paxeerSymbol: string; // "BTC"
  mark_price: number;
  index_price: number | null;
  open_interest: number;
  /** Last settled hourly funding rate at 18 decimals; null before the first settlement. */
  last_funding_rate_hourly: bigint | null;
  "24h_open": number | null;
  "24h_close": number | null;
  "24h_high": number | null;
  "24h_low": number | null;
  "24h_amount": number;
  "24h_volume": number;
}

/** Full ticker data keyed by paxeer symbol */
export type TickerMap = Record<string, TickerEntry>;

export interface RealtimePricesResult {
  prices: Record<string, number>;
  tickers: TickerMap;
}

export function tickerFromSnapshot(
  row: MarketSnapshot | FeedMarket,
): TickerEntry {
  if (row.mark_price === null) throw new Error("Market price unavailable");
  return {
    symbol: `PERP_${row.symbol}_USDC`,
    paxeerSymbol: row.symbol,
    mark_price: row.mark_price,
    index_price: row.index_price,
    open_interest: row.reported_open_interest,
    last_funding_rate_hourly: row.last_funding_rate_hourly,
    "24h_open": row.mark_price_24h,
    "24h_close": row.last_price,
    "24h_high": row.high_24h,
    "24h_low": row.low_24h,
    "24h_amount": row.amount_24h,
    "24h_volume": row.reported_volume_24h,
  };
}

/** One `/tickers` row as sent: `last_funding_rate_hourly` is the exact decimal string. */
export type TickerWire = FeedTicker;

export function tickerFromWire(row: TickerWire): TickerEntry {
  const market = normalizeFeedMarkets([row])[0];
  if (!market) throw new Error("Market price unavailable");
  return tickerFromSnapshot(market);
}

/** Fresh ticker entries keyed by their native market symbol. */
export function tickersFromWire(rows: TickerWire[]): TickerMap {
  return tickerMap(normalizeFeedMarkets(rows));
}

function tickerMap(rows: FeedMarket[]): TickerMap {
  return Object.fromEntries(
    rows.map((row) => [row.symbol, tickerFromSnapshot(row)]),
  );
}

export function useRealtimePrices({
  enabled = true,
}: { enabled?: boolean } = {}): RealtimePricesResult {
  const frame = useMarketsFrame(enabled);
  const now = usePriceFreshness(frame?.retained ? frame.rows : null);
  return useMemo(() => {
    const prices: Record<string, number> = {};
    const tickers: TickerMap = {};
    for (const row of frame?.rows ?? []) {
      if (
        row.mark_price === null ||
        (frame?.retained && !isPriceFresh(row, now))
      )
        continue;
      prices[row.symbol] = row.mark_price;
      tickers[row.symbol] = tickerFromSnapshot(row);
    }
    return { prices, tickers };
  }, [frame, now]);
}
// Imperative callers may request a bounded, deduplicated one-shot read.
// No module-level polling and no connections without active subscribers.
let inflight: Promise<TickerMap> | null = null;
export function fetchTickers(): Promise<TickerMap> {
  if (!inflight)
    inflight = fetchJsonWithPolicy<{ success: boolean; data: TickerWire[] }>(
      `${MARKET_DATA_URL}/tickers`,
    )
      .then((body) => {
        if (!body.success || !Array.isArray(body.data))
          throw new Error("Ticker feed unavailable");
        observePrices(body.data);
        return tickerMap(receiveFeedMarkets(body.data));
      })
      .finally(() => {
        inflight = null;
      });
  return inflight;
}
