import { useMemo } from "react";
import useSWRSubscription from "swr/subscription";
import { WSMessage } from "@paxeer-network/types";
import { priceWindowChange } from "@paxeer-network/paxeer-backend/core/perps/priceWindow";
import { useWS } from "../useWS";
import { useMarketList } from "./useMarket/market.store";
import { useMarkPricesStream } from "./useMarkPricesStream";

export const useMarketsStream = () => {
  const ws = useWS();
  const futures = useMarketList();
  const { data: markPrices } = useMarkPricesStream();

  const topic = "tickers";

  const { data: tickers } = useSWRSubscription("tickers", (_, { next }) => {
    const unsubscribe = ws.subscribe(topic, {
      onMessage: (message: any) => {
        next(null, message);
      },
    });

    return () => {
      unsubscribe?.();
    };
  });

  const value = useMemo(() => {
    if (!futures) return null;
    if (!tickers) {
      return futures.map((item) => {
        const markPrice = markPrices[item.symbol] ?? item.mark_price;
        const change = priceWindowChange(markPrice, item["24h_open"]);
        return markPrice == null
          ? { ...item, last_price: item["24h_close"] }
          : {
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
  }, [futures, tickers, markPrices]);

  return { data: value as unknown as WSMessage.Ticker[] };
};
