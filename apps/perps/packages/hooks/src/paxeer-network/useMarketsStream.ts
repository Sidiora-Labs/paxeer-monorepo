import { useEffect, useMemo, useState } from "react";
import useSWRSubscription from "swr/subscription";
import { WSMessage } from "@paxeer-network/types";
import { priceWindowChange } from "@paxeer-network/paxeer-backend/core/perps/priceWindow";
import { useWS } from "../useWS";
import { useMarketList } from "./useMarket/market.store";
import { useMarkPricesStream } from "./useMarkPricesStream";
import { resolveTickerMarkPrice } from "./tickerFallback";

const STREAM_STALE_AFTER_MS = 5_000;

export const useMarketsStream = () => {
  const ws = useWS();
  const futures = useMarketList();
  const { data: markPrices } = useMarkPricesStream();
  const [lastTickerAt, setLastTickerAt] = useState<number>();
  const [streamFresh, setStreamFresh] = useState(false);

  const topic = "tickers";

  const { data: tickers } = useSWRSubscription("tickers", (_, { next }) => {
    const unsubscribe = ws.subscribe(topic, {
      onMessage: (message: any) => {
        setLastTickerAt(Date.now());
        setStreamFresh(true);
        next(null, message);
      },
    });

    return () => {
      unsubscribe?.();
    };
  });

  useEffect(() => {
    if (!lastTickerAt) {
      setStreamFresh(false);
      return;
    }

    const refreshFreshness = () => {
      setStreamFresh(Date.now() - lastTickerAt <= STREAM_STALE_AFTER_MS);
    };
    refreshFreshness();
    const timer = setInterval(refreshFreshness, 1_000);
    return () => clearInterval(timer);
  }, [lastTickerAt]);

  const value = useMemo(() => {
    if (!futures) return null;
    if (!tickers || !streamFresh) {
      return futures.map((item) => {
        const markPrice = resolveTickerMarkPrice({
          globalMarkPrice: markPrices[item.symbol],
          streamFresh,
          restMarkPrice: item.mark_price,
        });
        if (markPrice == null)
          return { ...item, last_price: item["24h_close"] };
        const change = priceWindowChange(markPrice, item["24h_open"]);
        return {
          ...item,
          mark_price: markPrice,
          last_price: item["24h_close"],
          ["24h_close"]: markPrice,
          change: change === null ? undefined : change / 100,
        };
      });
    }

    return futures.map((item) => {
      const ticker = tickers.find(
        (t: WSMessage.Ticker) => t.symbol === item.symbol,
      );
      if (ticker) {
        const markPrice =
          markPrices[item.symbol] ??
          (Number.isFinite((ticker as any).mark_price)
            ? (ticker as any).mark_price
            : undefined) ??
          item.mark_price ??
          ticker.close;
        const change = priceWindowChange(markPrice, ticker.open);
        const data = {
          ...item,
          mark_price: markPrice,
          last_price: ticker.close,
          ["24h_close"]: markPrice,
          ["24h_open"]: ticker.open,
          /**
           * @deprecated
           * spelling mistake, use 24h_volume to instead, will be remove next version
           */
          ["24h_volumn"]: ticker.volume,
          ["24h_volume"]: ticker.volume,
          ["24h_amount"]: ticker.amount,
          change: change === null ? undefined : change / 100,
        };

        return data;
      }
      return item;
    });
  }, [futures, tickers, markPrices, streamFresh]);

  return { data: value as unknown as WSMessage.Ticker[] };
};
