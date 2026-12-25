import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import {
  FetchPolicyError,
  fetchWithPolicy as fetch,
} from "@paxeer-network/paxeer-backend/core/net/fetch";
import {
  activePoll,
  isPageActive,
  scheduleActive,
} from "@paxeer-network/paxeer-backend/core/net/realtime";
// Paxeer Xtrades uses the same index candles for history and live updates.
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

interface BarSubscription {
  cleanup: () => void;
}

export interface PerpsDatafeedOptions {
  onBars?: (bars: Bar[]) => void;
  onRetrying?: (retrying: boolean) => void;
}

interface PendingRequest {
  symbol: string;
  resolution?: string;
  cancel: () => void;
  run: <T>(url: string) => Promise<T>;
}

const retryDelays = [500, 1000, 2000, 4000, 5000];
const cancelledRequest = new Error("Candle request cancelled");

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

export class PerpsDatafeed implements IBasicDataFeed {
  private lastBarCache: Record<string, Bar> = {};
  private subscribers: Record<string, BarSubscription> = {};
  private pendingRequests = new Set<PendingRequest>();
  private retryingRequests = 0;
  private readonly options: PerpsDatafeedOptions;

  constructor(options: PerpsDatafeedOptions = {}) {
    this.options = options;
  }

  private beginRequest(
    symbol: string,
    resolution?: ResolutionString,
  ): PendingRequest {
    const normalized = normalizeFeedSymbol(symbol);
    const nextResolution = resolution ? String(resolution) : undefined;

    let timerCancel: (() => void) | undefined;
    let controller: AbortController | undefined;
    let stopped = false;
    let retrying = false;
    let rejectRequest: ((reason?: unknown) => void) | undefined;
    const setRetrying = (value: boolean) => {
      if (value === retrying) return;
      retrying = value;
      this.retryingRequests += value ? 1 : -1;
      this.options.onRetrying?.(this.retryingRequests > 0);
    };
    const request: PendingRequest = {
      symbol: normalized,
      resolution: nextResolution,
      cancel: () => {
        stopped = true;
        timerCancel?.();
        controller?.abort();
        this.pendingRequests.delete(request);
        setRetrying(false);
        rejectRequest?.(cancelledRequest);
      },
      run: <T>(url: string) =>
        new Promise<T>((resolve, reject) => {
          rejectRequest = reject;
          let attempt = 0;
          const run = async () => {
            if (stopped) {
              reject(cancelledRequest);
              return;
            }
            if (!isPageActive()) {
              // A page in the background is not a failing one.
              if (!navigator.onLine) setRetrying(true);
              timerCancel = scheduleActive(run, 0, url);
              return;
            }
            controller = new AbortController();
            try {
              const response = await fetch(url, {
                signal: controller.signal,
                timeoutMs: 10000,
                retries: 0,
              });
              if (!response.ok) {
                throw new FetchPolicyError(
                  "http",
                  url,
                  `Request failed (HTTP ${response.status})`,
                  { status: response.status },
                );
              }
              const data = await response.json();
              this.pendingRequests.delete(request);
              setRetrying(false);
              resolve(data as T);
            } catch (error) {
              if (stopped || controller.signal.aborted) {
                reject(cancelledRequest);
                return;
              }
              const retryable =
                error instanceof FetchPolicyError &&
                (error.kind === "network" ||
                  error.kind === "timeout" ||
                  error.kind === "parse" ||
                  error.status === 429 ||
                  (error.status !== undefined && error.status >= 500));
              if (!retryable) {
                this.pendingRequests.delete(request);
                setRetrying(false);
                reject(error);
                return;
              }
              setRetrying(true);
              const delay =
                retryDelays[Math.min(attempt++, retryDelays.length - 1)];
              timerCancel = scheduleActive(run, delay, url);
            }
          };
          void run();
        }),
    };
    this.pendingRequests.add(request);
    return request;
  }

  private cancelPending(): void {
    [...this.pendingRequests].forEach((request) => request.cancel());
  }

  private runRequest<T>(request: PendingRequest, url: string): Promise<T> {
    return request.run<T>(url);
  }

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
    const request = this.beginRequest(symbolName);
    this.runRequest<any>(request, url)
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
      .catch(
        (err) =>
          err !== cancelledRequest &&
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
    const request = this.beginRequest(
      symbolInfo.ticker ?? symbolInfo.name,
      resolution,
    );
    this.runRequest<any>(request, url)
      .then((data) => {
        if (data.s === "no_data") {
          onResult([], { noData: true, nextTime: data.nextTime });
          this.options.onBars?.([]);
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
        if (bars.length > 0) this.options.onBars?.(bars);
      })
      .catch(
        (err) =>
          err !== cancelledRequest &&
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
    onResetCacheNeededCallback: () => void,
  ): void {
    const symbolKey = symbolInfo.ticker ?? symbolInfo.name;
    const seriesKey = barSeriesKey(symbolKey, resolution);

    this.unsubscribeBars(listenerGuid);
    let active = true;
    const pushBar = (bar: Bar) => {
      const cached = this.lastBarCache[seriesKey];
      if (!active || (cached && bar.time < cached.time)) return;
      if (
        !cached ||
        bar.time !== cached.time ||
        bar.open !== cached.open ||
        bar.high !== cached.high ||
        bar.low !== cached.low ||
        bar.close !== cached.close ||
        bar.volume !== cached.volume
      ) {
        this.lastBarCache[seriesKey] = bar;
        onTick(bar);
      }
    };

    // Read the closing interval again before advancing to the next candle.
    const lookback = Math.max(300, (Number(resolution) || 1440) * 60);
    let failedAt: number | undefined;
    const poll = () => {
      const now = Math.floor(Date.now() / 1000);
      const qs = new URLSearchParams({
        symbol: symbolKey,
        resolution: String(resolution),
        from: String(now - 2 * lookback),
        to: String(now + 1),
        countback: "2",
      });

      return fetch(candleFeedUrl("history", symbolKey, qs), {
        retries: 0,
        timeoutMs: 10_000,
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.s !== "ok" || !data.t?.length) {
            failedAt ??= Date.now();
            return;
          }

          for (let idx = 0; idx < data.t.length; idx++) {
            pushBar({
              time: data.t[idx] * 1000,
              open: data.o[idx],
              high: data.h[idx],
              low: data.l[idx],
              close: data.c[idx],
              volume: data.v?.[idx],
            });
          }
          if (
            failedAt !== undefined &&
            Date.now() - failedAt > lookback * 1000
          ) {
            failedAt = undefined;
            onResetCacheNeededCallback();
          } else {
            failedAt = undefined;
          }
        })
        .catch(() => {
          failedAt ??= Date.now();
        });
    };

    const stopPoll = activePoll(poll, 2000);
    this.subscribers[listenerGuid] = {
      cleanup: () => {
        active = false;
        stopPoll();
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

  remove(): void {
    this.cancelPending();
    Object.keys(this.subscribers).forEach((listenerGuid) =>
      this.unsubscribeBars(listenerGuid),
    );
  }
}
