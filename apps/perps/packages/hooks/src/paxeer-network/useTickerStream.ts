import { useEffect, useMemo, useRef, useState } from "react";
import { API, SDKError } from "@paxeer-network/types";
import {
  infoFieldsOfTicker,
  priceWindowChange,
  changeFraction,
  dailyPriceRange,
} from "@paxeer-network/paxeer-backend/core/perps/priceWindow";
import { useQuery } from "../useQuery";
import { useWS } from "../useWS";
import { useIndexPrice } from "./useIndexPrice";
import {
  useMarketSnapshot,
  useMarketsRetained,
} from "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream";
import {
  usePriceFreshness,
  isPriceFresh,
} from "@paxeer-network/paxeer-backend/hooks/perps/usePriceFreshness";
import { toNativeSymbol } from "@paxeer-network/paxeer-backend/nativeMetadata";
import { useMarkPricesStream } from "./useMarkPricesStream";
import { useMarketMap } from "./useMarket/market.store";
import { useOpenInterest } from "./useOpenInterest";
import { resolveTickerMarkPrice } from "./tickerFallback";
import { candleFeedUrl } from "@paxeer-network/paxeer-backend/core/feeds";
import { activePoll } from "@paxeer-network/paxeer-backend/core/net/realtime";
import { fetchWithPolicy } from "@paxeer-network/paxeer-backend/core/net/fetch";
import { getAuthenticatedFeedMarket } from "@paxeer-network/paxeer-backend/nativeFeedMarkets";

const DIRECT_TICKER_REFRESH_MS = 5_000;
const STREAM_STALE_AFTER_MS = 5_000;

export const useTickerStream = (symbol: string, includeRange = false) => {
  if (!symbol) {
    throw new SDKError("Symbol is required");
  }
  const marketMap = useMarketMap();
  const bootstrap = getAuthenticatedFeedMarket(symbol);
  const { data: queriedInfo } = useQuery<Partial<API.MarketInfo>>(
    `/v1/public/futures/${symbol}`,
    {
      fallbackData: bootstrap
        ? {
            symbol,
            mark_price: bootstrap.mark_price ?? undefined,
            index_price: bootstrap.index_price ?? undefined,
            last_funding_rate_hourly: bootstrap.last_funding_rate_hourly,
            "24h_open": bootstrap.mark_price_24h ?? undefined,
            "24h_high": bootstrap.high_24h ?? undefined,
            "24h_low": bootstrap.low_24h ?? undefined,
          }
        : undefined,
      revalidateOnFocus: false,
      revalidateOnMount: bootstrap == null,
      refreshInterval: DIRECT_TICKER_REFRESH_MS,
    },
  );
  const info = marketMap?.[symbol] ?? queriedInfo;
  const snapshot = useMarketSnapshot(toNativeSymbol(symbol));
  const retained = useMarketsRetained();
  const now = usePriceFreshness(retained && snapshot ? [snapshot] : null);

  const [tickerState, setTickerState] = useState<
    { value: any; receivedAt: number } | undefined
  >();
  const [streamFresh, setStreamFresh] = useState(false);

  const symbolRef = useRef<string>(symbol);
  symbolRef.current = symbol;

  const ws = useWS();

  useEffect(() => {
    const unsubscribe = ws.subscribe(
      // { event: "subscribe", topic: "markprices" },
      `${symbol}@ticker`,
      {
        onMessage: (message: any) => {
          // when current symbol is not the same as the ws symbol, skip update data and auto unsubscribe old symbol ws
          if (message.symbol !== symbolRef.current) {
            unsubscribe?.();
            return;
          }

          setTickerState({ value: message, receivedAt: Date.now() });
          setStreamFresh(true);
        },
      },
    );

    return () => {
      setTickerState(undefined);
      setStreamFresh(false);
      unsubscribe?.();
    };
  }, [symbol]);

  useEffect(() => {
    if (!tickerState) return;
    const refreshFreshness = () => {
      setStreamFresh(
        Date.now() - tickerState.receivedAt <= STREAM_STALE_AFTER_MS,
      );
    };
    refreshFreshness();
    const timer = setInterval(refreshFreshness, 1_000);
    return () => clearInterval(timer);
  }, [tickerState]);

  const ticker = tickerState?.value;

  const { data: markPrices } = useMarkPricesStream();
  const { data: indexPrice } = useIndexPrice(symbol);
  const { data: openInterest } = useOpenInterest(symbol);

  const markPrice = useMemo(() => {
    return markPrices?.[symbol];
  }, [markPrices, symbol]);

  const value = useMemo(() => {
    // During reconnect use the same fresh mark as the order form.
    if (snapshot) {
      const mark = snapshot.mark_price;
      const open = snapshot.mark_price_24h;
      const price = retained
        ? (markPrice ?? (isPriceFresh(snapshot, now) ? mark : undefined))
        : (mark ?? undefined);
      const change = priceWindowChange(price, open);
      const index = snapshot.index_price;
      return {
        ...info,
        symbol,
        mark_price: price,
        index_price: index,
        open_interest: index ? snapshot.open_interest / index : undefined,
        last_price: snapshot.last_price,
        "24h_close": price,
        "24h_open": open || undefined,
        "24h_high": snapshot.high_24h,
        "24h_low": snapshot.low_24h,
        "24h_amount": snapshot.volume_24h,
        "24h_volume": snapshot.amount_24h,
        "24h_volumn": snapshot.amount_24h,
        change: changeFraction(change),
        "24h_change":
          change === null || price == null || open == null
            ? undefined
            : price - open,
      };
    }
    if (!info) return null;
    if (marketMap?.[symbol] && info.mark_price == null) return info;
    const tickerMarkPrice =
      ticker && ticker.symbol === symbol && Number.isFinite(ticker.mark_price)
        ? ticker.mark_price
        : undefined;
    const effectiveMarkPrice = resolveTickerMarkPrice({
      globalMarkPrice: markPrice,
      streamFresh,
      streamMarkPrice: tickerMarkPrice,
      restMarkPrice: info.mark_price,
    });

    const streamTicker =
      streamFresh && ticker && ticker.symbol === symbol ? ticker : undefined;

    if (!streamTicker) {
      if (
        typeof effectiveMarkPrice !== "number" ||
        !Number.isFinite(effectiveMarkPrice)
      )
        return info;
      const open = info["24h_open"];
      const change = priceWindowChange(effectiveMarkPrice, open);
      return {
        ...info,
        mark_price: effectiveMarkPrice,
        "24h_close": effectiveMarkPrice,
        "24h_open": open,
        change: changeFraction(change),
        "24h_change":
          change === null || open == null
            ? undefined
            : effectiveMarkPrice - open,
      };
    }

    const displayPrice = effectiveMarkPrice;

    const config: any = {
      ...info,
      mark_price: displayPrice,
      index_price: indexPrice,
      open_interest: openInterest ?? marketMap?.[symbol]?.open_interest,
    };

    Object.assign(config, infoFieldsOfTicker(ticker));
    config.last_price = ticker.close;
    config.mark_price = displayPrice;
    config["24h_close"] = displayPrice;

    const change = priceWindowChange(displayPrice, ticker.open);
    config["change"] = changeFraction(change);
    config["24h_change"] =
      change === null || displayPrice == null
        ? undefined
        : displayPrice - ticker.open;
    return config;
  }, [
    snapshot,
    retained,
    now,
    info,
    symbol,
    ticker,
    streamFresh,
    markPrice,
    indexPrice,
    openInterest,
    marketMap,
  ]);

  const [range, setRange] = useState<{
    symbol: string;
    high: number;
    low: number;
  }>();
  const needsRange =
    includeRange &&
    value?.symbol === symbol &&
    (value["24h_high"] == null || value["24h_low"] == null);
  useEffect(() => {
    setRange(undefined);
    if (!needsRange) return;
    const controller = new AbortController();
    const stop = activePoll(
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const params = new URLSearchParams({
          resolution: "1",
          from: String(now - 86460),
          to: String(now + 1),
          countback: "1441",
        });
        try {
          const response = await fetchWithPolicy(
            candleFeedUrl("history", symbol, params),
            {
              signal: controller.signal,
              retries: 0,
            },
          );
          const result = response.ok
            ? dailyPriceRange(await response.json(), Date.now())
            : undefined;
          if (!controller.signal.aborted)
            setRange(result && { symbol, ...result });
        } catch {
          if (!controller.signal.aborted) setRange(undefined);
        }
      },
      60000,
      "now",
    );
    return () => {
      controller.abort();
      stop();
    };
  }, [symbol, needsRange]);

  if (needsRange && range?.symbol === symbol) {
    return {
      ...value,
      "24h_high": value["24h_high"] ?? range.high,
      "24h_low": value["24h_low"] ?? range.low,
    };
  }
  return value as API.MarketInfo & { change?: number; "24h_change"?: number };
};
