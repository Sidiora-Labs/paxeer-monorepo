// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inferMarketPriceStatus } from "../../core/perps/marketPriceStatus";
let store: typeof import("../../marketPause");
const time = 1_800_000_000_000;
const days = 3 * 86_400_000;
const fetchMarkets = vi.fn<typeof fetch>();

function rows(lag = 0) {
  return [
    { symbol: "LUMEX", last_updated: time - lag },
    { symbol: "VORIN", last_updated: time },
    { symbol: "ZELIQ", last_updated: time - 1_000 },
  ];
}

function response(lag = 0) {
  return Response.json({ markets: rows(lag), ts: time });
}

function visibility(hidden: boolean) {
  act(() => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(async () => {
  vi.resetModules();
  store = await import("../../marketPause");
  vi.useFakeTimers();
  vi.setSystemTime(time + 3_600_000);
  vi.stubGlobal("fetch", fetchMarkets);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchMarkets.mockReset();
  vi.useRealTimers();
});

it.each([
  [0, false],
  [59_000, false],
  [59_999, false],
  [60_000, true],
  [days, true],
] as const)(
  "compares a lag of %i ms within one answer despite clock skew",
  (lag, stale) => {
    const result = inferMarketPriceStatus(rows(lag));
    expect(result.get("LUMEX")).toEqual({
      price_time: time - lag,
      price_stale: stale,
      price_max_age_ms: null,
    });
    expect(result.get("VORIN")?.price_stale).toBe(false);
    expect(result.get("ZELIQ")?.price_stale).toBe(false);
  },
);

it("does not infer from a short, duplicate or malformed answer", () => {
  const [old, fresh] = rows(days);
  for (const input of [
    null,
    {},
    "bad",
    [old, fresh],
    [old, fresh, fresh],
    [old, fresh, null],
  ]) {
    expect(inferMarketPriceStatus(input).size).toBe(0);
  }
});

it("never treats a missing time, seconds or nonsense as a price timestamp", () => {
  for (const last_updated of [
    null,
    undefined,
    0,
    -1,
    NaN,
    Infinity,
    true,
    [],
    String(time),
    time / 1000,
    time + 0.5,
    Number.MAX_SAFE_INTEGER,
  ]) {
    const result = inferMarketPriceStatus([
      ...rows(),
      { symbol: "KEVIA", last_updated },
    ]);
    expect(result.get("KEVIA")?.price_stale ?? null).toBeNull();
    expect(result.get("LUMEX")?.price_stale).not.toBe(true);
  }
});

function subscribe() {
  return renderHook(() => store.useMarketPause("PERP_LUMEX_USDC"));
}

function service(...flags: (boolean | null | undefined)[]) {
  act(() =>
    store.observePrices(
      rows().map((row, i) => ({ ...row, price_stale: flags[i] })),
    ),
  );
}

it("shares a reader with the list even without a ticker and ignores a lone old answer", async () => {
  fetchMarkets
    .mockResolvedValueOnce(response(days))
    .mockImplementation(async () => response());
  const notice = subscribe();
  const list = renderHook(() => store.usePausedMarkets());
  await advance(0);
  expect(fetchMarkets).toHaveBeenCalledTimes(1);
  expect(notice.result.current).toBeUndefined();
  await advance(2000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  expect(list.result.current.size).toBe(0);
  await advance(30000);
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
  expect(notice.result.current).toBeUndefined();
});

it("keeps an old trade healthy through a six second read and aborts on last unsubscribe", async () => {
  store.observePrices(rows(days));
  fetchMarkets.mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve(response()), 6000)),
  );
  const first = subscribe();
  const second = subscribe();
  await advance(6000);
  expect(second.result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(1);
  expect(new URL(String(fetchMarkets.mock.calls[0][0])).pathname).toBe(
    "/api/markets",
  );
  first.unmount();
  await advance(24000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  second.unmount();
  expect(fetchMarkets.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await advance(60000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
});

it("waits two seconds after the first six second answer before asking again", async () => {
  fetchMarkets.mockImplementation(
    () =>
      new Promise((resolve) => setTimeout(() => resolve(response(days)), 6000)),
  );
  const { result } = subscribe();
  await advance(7999);
  expect(fetchMarkets).toHaveBeenCalledTimes(1);
  await advance(6000);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(result.current?.since).toBe(time - days);
});

it("keeps a pause through three minutes of failures and recovers in one read", async () => {
  fetchMarkets
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(response(days))
    .mockRejectedValue(new Error("unavailable"));
  const { result } = subscribe();
  await advance(182000);
  expect(result.current?.since).toBe(time - days);
  fetchMarkets.mockResolvedValueOnce(response());
  await advance(10000);
  expect(result.current).toBeUndefined();
});

it("does not overlap or accept overdue answers", async () => {
  let finish!: (value: Response) => void;
  fetchMarkets
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(response(days));
  const { result } = subscribe();
  await advance(14999);
  expect(fetchMarkets.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await advance(1);
  expect(fetchMarkets.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await advance(165000);
  expect(fetchMarkets).toHaveBeenCalledTimes(1);
  finish(response(days));
  await advance(1000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  expect(result.current).toBeUndefined();
});

it("waits while hidden and refreshes immediately when visible again", async () => {
  visibility(true);
  fetchMarkets
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(response());
  const { result } = subscribe();
  await advance(60000);
  expect(fetchMarkets).not.toHaveBeenCalled();
  visibility(false);
  await advance(2000);
  expect(result.current?.since).toBe(time - days);
  visibility(true);
  await advance(180000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  expect(result.current?.since).toBe(time - days);
  visibility(false);
  await advance(0);
  expect(result.current).toBeUndefined();
});

it("uses a service boolean exclusively per symbol and stops on complete coverage", async () => {
  fetchMarkets.mockImplementation(async () => response(days));
  service(false, true, null);
  const { result } = subscribe();
  await advance(2000);
  service(false, true, null);
  expect(store.marketPause("VORIN")).toEqual({ since: null });
  await advance(60000);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
  expect(store.marketPause("VORIN")).toEqual({ since: null });
  service(false, false, false);
  await advance(90000);
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
  expect(store.marketPause("VORIN")).toBeUndefined();
});

it("starts without quotes and ignores malformed answers and error envelopes", async () => {
  fetchMarkets
    .mockResolvedValueOnce(Response.json({ success: false, data: rows(days) }))
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(Response.json({ markets: rows().slice(1) }));
  const { result } = subscribe();
  await advance(32000);
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
  expect(result.current).toBeUndefined();
});

it("never starts with complete service coverage", async () => {
  service(false, false, false);
  subscribe();
  await advance(60000);
  expect(fetchMarkets).not.toHaveBeenCalled();
});

it("does not combine one old answer with a single service warning", async () => {
  fetchMarkets.mockImplementation(async () => response(days));
  const { result } = subscribe();
  await advance(1500);
  service(true);
  await advance(2000);
  expect(result.current).toBeUndefined();
  service(true);
  expect(result.current).toEqual({ since: null });
  service(false);
  await advance(60000);
  expect(result.current).toBeUndefined();
});

it("does not let full frames, null flags or socket interrupts reset an interim reading", async () => {
  fetchMarkets.mockImplementation(async () => response(days));
  const { result } = subscribe();
  await advance(1000);
  store.observePrices(rows().slice(1));
  service(null);
  store.interruptPriceReadings();
  await advance(1000);
  expect(result.current?.since).toBe(time - days);
  service(false, false, false);
  expect(result.current).toBeUndefined();
  await advance(60000);
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
});

it("checks again after thirty seconds when healthy and confirms a newly old price by 32 seconds", async () => {
  fetchMarkets
    .mockResolvedValueOnce(response())
    .mockImplementation(async () => response(days));
  const { result } = subscribe();
  await advance(29999);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(1);
  await advance(2000);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(result.current?.since).toBe(time - days);
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
});

it("keeps a service warning pending across full summaries and uses its own price time", async () => {
  fetchMarkets.mockImplementation(async () => response());
  service(true);
  const { result } = subscribe();
  await advance(2000);
  expect(result.current).toBeUndefined();
  act(() =>
    store.observePrices(
      [{ symbol: "PERP_LUMEX_USDC", price_time: time, price_stale: true }],
      false,
    ),
  );
  expect(result.current?.since).toBe(time);
  await advance(30000);
  expect(result.current?.since).toBe(time);
  service(false);
  expect(result.current).toBeUndefined();
});

it("rejects late body data after the service has reopened the market", async () => {
  let finish!: (response: Response) => void;
  fetchMarkets
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(response(days))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const { result } = subscribe();
  await advance(12000);
  expect(result.current?.since).toBe(time - days);
  service(false, false, false);
  expect(fetchMarkets.mock.calls[2][1]?.signal?.aborted).toBe(true);
  expect(result.current).toBeUndefined();
  finish(response(days));
  await advance(60000);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
});

it("ignores the answer of a read cancelled by hiding the tab", async () => {
  let finish!: (response: Response) => void;
  fetchMarkets
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(response(days))
    .mockResolvedValueOnce(response());
  const { result } = subscribe();
  visibility(true);
  expect(fetchMarkets.mock.calls[0][1]?.signal?.aborted).toBe(true);
  finish(response(days));
  await advance(30000);
  visibility(false);
  await advance(0);
  expect(result.current).toBeUndefined();
  await advance(2000);
  expect(result.current).toBeUndefined();
  expect(fetchMarkets).toHaveBeenCalledTimes(3);
});
