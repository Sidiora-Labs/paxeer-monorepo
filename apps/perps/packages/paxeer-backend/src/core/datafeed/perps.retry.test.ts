import { afterEach, describe, expect, it, vi } from "vitest";
import { PerpsDatafeed } from "./perps";

const symbolInfo = {
  name: "BTC",
  ticker: "BTC",
} as any;
const period = {
  from: 1,
  to: 2,
  countBack: 2,
  firstDataRequest: true,
} as any;

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("PerpsDatafeed candle recovery", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries three refusals and returns bars exactly once", async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValue(
        response({ s: "ok", t: [2], o: [1], h: [2], l: [0], c: [1.5] }),
      );
    vi.stubGlobal("fetch", fetch);
    const feed = new PerpsDatafeed();
    const onResult = vi.fn();
    const onError = vi.fn();
    feed.getBars(symbolInfo, "1" as any, period, onResult, onError);

    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);

    expect(fetch).toHaveBeenCalledTimes(4);
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("passes a real no-data response through without retrying", async () => {
    const fetch = vi.fn().mockResolvedValue(response({ s: "no_data" }));
    vi.stubGlobal("fetch", fetch);
    const feed = new PerpsDatafeed();
    const onResult = vi.fn();
    feed.getBars(symbolInfo, "1" as any, period, onResult, vi.fn());
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0][0]).toEqual([]);
  });

  it("cancels stale retries when the market changes", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    const feed = new PerpsDatafeed();
    feed.getBars(symbolInfo, "1" as any, period, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(1);
    feed.getBars(
      { ...symbolInfo, ticker: "ETH", name: "ETH" },
      "1" as any,
      period,
      vi.fn(),
      vi.fn(),
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(7);
  });

  it("retries a hanging request after its ten second deadline", async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("timed out", "AbortError")),
            );
          }),
      )
      .mockResolvedValue(response({ s: "no_data" }));
    vi.stubGlobal("fetch", fetch);
    const feed = new PerpsDatafeed();
    const onResult = vi.fn();
    feed.getBars(symbolInfo, "1" as any, period, onResult, vi.fn());
    await vi.advanceTimersByTimeAsync(10000);
    await vi.advanceTimersByTimeAsync(500);
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
