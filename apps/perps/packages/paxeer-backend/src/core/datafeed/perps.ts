import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { fetchWithPolicy as fetch } from "@paxeer-network/paxeer-backend/core/net/fetch";
import { activePoll } from "@paxeer-network/paxeer-backend/core/net/realtime";
import {
  subscribeLiveTrades,
  type SidPaxTrade,
} from "../../hooks/perps/useSidPaxMarketStream";

import type {
  IBasicDataFeed,
  LibrarySymbolInfo,
  ResolutionString,
  Bar,
  PeriodParams,
  HistoryCallback,
  DatafeedErrorCallback,
  OnReadyCallback,
  ResolveCallback,
  SubscribeBarsCallback,
  SearchSymbolsCallback,
} from "@paxeer-network/paxeer-backend/types/tradingview";
import { tvResolutionToKlineInterval } from "@paxeer-network/paxeer-backend/hooks/perps/useSidPaxMarketStream";

import {
  candleFeedUrl,
  getCandleFeedSymbols,
  normalizeFeedSymbol,
} from "@paxeer-network/paxeer-backend/core/feeds";

// Read the public gateway directly. App-domain /api routing must not be a
// dependency for charts. Browser Origin authorizes these keyless requests.

interface BarSubscription {
  cleanup: () => void;
}

function barSeriesKey(symbol: string, resolution: ResolutionString): string {
  const interval =
    tvResolutionToKlineInterval(String(resolution)) ?? String(resolution);
  return `${normalizeFeedSymbol(symbol)}:${interval}`;
}

// The history API supplies up to 8h intraday bars and daily bars.
// Let the chart build 12h from 4h and calendar weeks/months from days.
const intraday = ["1", "2", "3", "5", "15", "30", "60", "240", "480"];
const resolutions = [
  ...intraday,
  "120",
  "360",
  "720",
  "1D",
  "3D",
  "1W",
  "1M",
] as ResolutionString[];

export function addFill(
  previous: Bar | undefined,
  resolution: string,
  trade: SidPaxTrade,
): Bar | undefined {
  const width = (Number(resolution) || 1440) * 60000;
  const time = Math.floor(trade.trade_time / width) * width;
  if (previous && time < previous.time) return;
  const current = previous?.time === time ? previous : undefined;
  const open = current?.open ?? previous?.close ?? trade.price;
  return {
    time,
    open,
    high: Math.max(current?.high ?? open, trade.price),
    low: Math.min(current?.low ?? open, trade.price),
    close: trade.price,
    volume: (current?.volume ?? 0) + trade.contracts,
  };
}

export class PerpsDatafeed implements IBasicDataFeed {
  private lastBarCache: Record<string, Bar> = {};
  private subscribers: Record<string, BarSubscription> = {};

  onReady(callback: OnReadyCallback): void {
    // These are the capabilities implemented by this adapter. Resolving a
    // market need not wait for a different market's configuration endpoint.
    setTimeout(
      () =>
        callback({
          supported_resolutions: resolutions,
          supports_marks: false,
          supports_time: true,
          supports_timescale_marks: false,
        }),
      0,
    );
  }

  searchSymbols(
    userInput: string,
    _exchange: string,
    _symbolType: string,
    onResult: SearchSymbolsCallback,
  ): void {
    const matches = getCandleFeedSymbols()
      .filter((symbol) => symbol.includes(userInput.toUpperCase()))
      .map((symbol) => ({
        symbol,
        ticker: symbol,
        full_name: symbol,
        description: symbol,
        exchange: "HyperPax",
        type: "crypto",
      }));
    setTimeout(() => onResult(matches), 0);
  }

  resolveSymbol(
    symbolName: string,
    onResolve: ResolveCallback,
    onError: DatafeedErrorCallback,
  ): void {
    let url: string;
    try {
      url = candleFeedUrl("symbols", symbolName);
    } catch (error) {
      setTimeout(() => onError(String(error)), 0);
      return;
    }
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Symbol not found: ${symbolName}`);
        return r.json();
      })
      .then((data) => {
        const producerSymbol = data.ticker ?? data.name;
        if (
          data.s === "error" ||
          typeof producerSymbol !== "string" ||
          normalizeFeedSymbol(producerSymbol) !==
            normalizeFeedSymbol(symbolName)
        ) {
          throw new Error(`Producer has no candle feed for ${symbolName}`);
        }
        const symbolInfo: LibrarySymbolInfo = {
          name: data.name || symbolName,
          ticker: data.ticker || symbolName,
          description: data.description || symbolName,
          type: data.type || "crypto",
          session: data.session || "24x7",
          exchange: data.exchange || "HyperPax",
          listed_exchange: data.listed_exchange || "HyperPax",
          timezone: (data.timezone ||
            "Etc/UTC") as LibrarySymbolInfo["timezone"],
          format: data.format || "price",
          pricescale: data.pricescale || 100,
          minmov: data.minmov || 1,
          has_intraday: data.has_intraday !== false,
          has_daily: data.has_daily !== false,
          intraday_multipliers: intraday,
          daily_multipliers: ["1"],
          has_weekly_and_monthly: false,
          supported_resolutions: resolutions,
          data_status: data.data_status || "streaming",
        };
        onResolve(symbolInfo);
      })
      .catch((err) =>
        onError(
          `Candle feed unavailable for ${symbolName}: ${errorMessageForDisplay(err)}`,
        ),
      );
  }

  getBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: ResolutionString,
    periodParams: PeriodParams,
    onResult: HistoryCallback,
    onError: DatafeedErrorCallback,
  ): void {
    const { from, to, countBack } = periodParams;
    const seriesKey = barSeriesKey(
      symbolInfo.ticker ?? symbolInfo.name,
      resolution,
    );
    const qs = new URLSearchParams({
      symbol: symbolInfo.ticker ?? symbolInfo.name,
      resolution: String(resolution),
      from: String(from),
      to: String(to),
    });
    // Calendar aggregation can request more than the history route's page limit.
    if (countBack) qs.set("countback", String(Math.min(countBack, 10_000)));

    let url: string;
    try {
      url = candleFeedUrl("history", symbolInfo.ticker ?? symbolInfo.name, qs);
    } catch (error) {
      setTimeout(() => onError(String(error)), 0);
      return;
    }
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data.s === "no_data") {
          onResult([], { noData: true, nextTime: data.nextTime });
          return;
        }
        if (data.s !== "ok") {
          onError(
            `Candle feed unavailable for ${symbolInfo.ticker ?? symbolInfo.name}: ${data.errmsg || data.error || data.s || "Producer has no candle feed"}`,
          );
          return;
        }

        const bars: Bar[] = [];
        const len = data.t?.length ?? 0;
        for (let i = 0; i < len; i++) {
          bars.push({
            time: data.t[i] * 1000,
            open: data.o[i],
            high: data.h[i],
            low: data.l[i],
            close: data.c[i],
            volume: data.v?.[i],
          });
        }

        if (bars.length > 0) {
          const lastBar = bars[bars.length - 1];
          const cached = this.lastBarCache[seriesKey];
          if (lastBar && (!cached || lastBar.time > cached.time)) {
            this.lastBarCache[seriesKey] = lastBar;
          }
        }

        onResult(bars, { noData: bars.length === 0 });
      })
      .catch((err) =>
        onError(
          `Candle feed unavailable for ${symbolInfo.ticker ?? symbolInfo.name}: ${errorMessageForDisplay(err)}`,
        ),
      );
  }

  subscribeBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: ResolutionString,
    onTick: SubscribeBarsCallback,
    listenerGuid: string,
    _onResetCacheNeededCallback: () => void,
  ): void {
    const symbolKey = symbolInfo.ticker ?? symbolInfo.name;
    const seriesKey = barSeriesKey(symbolKey, resolution);

    this.unsubscribeBars(listenerGuid);
    let current = this.lastBarCache[seriesKey];
    let revision = 0;
    let closed = false;
    const pushBar = (bar: Bar) => {
      if (!closed && (!current || bar.time >= current.time)) {
        current = bar;
        this.lastBarCache[seriesKey] = bar;
        onTick(bar);
      }
    };

    // History filters by candle open time. Calendar bars are built from days.
    const lookback = Math.max(300, (Number(resolution) || 1440) * 60);
    const repair = () => {
      const requested = ++revision;
      const now = Math.floor(Date.now() / 1000);
      const qs = new URLSearchParams({
        symbol: symbolKey,
        resolution: String(resolution),
        from: String(now - lookback),
        to: String(now + 1),
        countback: "1",
      });

      return fetch(candleFeedUrl("history", symbolKey, qs))
        .then((r) => r.json())
        .then((data) => {
          if (requested !== revision || data.s !== "ok" || !data.t?.length)
            return;

          const idx = data.t.length - 1;
          pushBar({
            time: data.t[idx] * 1000,
            open: data.o[idx],
            high: data.h[idx],
            low: data.l[idx],
            close: data.c[idx],
            volume: data.v?.[idx],
          });
        })
        .catch(() => {});
    };

    const stop =
      subscribeLiveTrades(normalizeFeedSymbol(symbolKey), (trade) => {
        if (!trade) {
          void repair();
          return;
        }
        const bar = addFill(current, String(resolution), trade);
        if (bar) {
          revision++;
          pushBar(bar);
        }
      }) ?? activePoll(repair, 2000);
    this.subscribers[listenerGuid] = {
      cleanup: () => {
        closed = true;
        stop();
      },
    };
  }

  unsubscribeBars(listenerGuid: string): void {
    const sub = this.subscribers[listenerGuid];
    if (sub) {
      sub.cleanup();
      delete this.subscribers[listenerGuid];
    }
  }
}
