// @vitest-environment jsdom
import React from "react";
import { loadEarlyMarket } from "../apps/web/src/native/earlyMarketBootstrap";
import { useMarketsStream } from "../packages/hooks/src/paxeer-network/useMarketsStream";
import { Numeral } from "../packages/ui/src/typography/numeral";
import capture from "./market-window.json";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeRuntime } from "../packages/hooks/src/native/NativeRuntime";
import { useTickerStream } from "../packages/hooks/src/paxeer-network/useTickerStream";
import { useNativeOrderEntry } from "../packages/hooks/src/native/useNativeOrderEntry";
import { useMarkPrice } from "../packages/hooks/src/paxeer-network/useMarkPrice";
import { useRealtimePrices } from "../packages/paxeer-backend/src/hooks/perps/useRealtimePrices";
import { getNativeSnapshot } from "../packages/paxeer-backend/src/runtime";
import { readAuthenticatedFeedMarkets } from "../packages/paxeer-backend/src/nativeFeedMarkets";
import { readNativeChainMarkets } from "../packages/paxeer-backend/src/nativeChainMarkets";
import {
  applyMarketUpdate,
  useMarketsSnapshot,
  useMarketSnapshot,
  useMarketsStreamConnection,
  useMarketsTotals,
} from "../packages/paxeer-backend/src/hooks/perps/useMarketsStream";

vi.mock("@paxeer-network/paxeer-backend/walletRuntime", () => ({
  useAccount: () => ({ isConnected: false }),
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/usePerpsMarkets", () => ({
  usePerpsMarkets: () => ({ catalog: [] }),
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/useFeeTier", () => ({
  useFeeTier: () => ({}),
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/useMarginMode", () => ({
  useMarginMode: () => ({}),
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats", () => {
  const portfolio = {
    positions: [],
    freeCollateral: 1000,
    maintenanceMarginUsd: null,
  };
  return { usePortfolioStats: () => portfolio };
});
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/useVault", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/nativeClient", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/nativeChainMarkets", () => ({
  readNativeChainMarkets: vi.fn(async () => []),
}));
vi.mock("../packages/hooks/src/useQuery", () => ({ useQuery: () => ({}) }));

vi.mock("@paxeer-network/paxeer-backend/nativeTrading", async () => ({
  planNativeOrder: (
    await import("../packages/paxeer-backend/src/nativeOrderPlan")
  ).planNativeOrder,
  nativeOrderKey: () => "market",
}));

class Socket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static sockets: Socket[] = [];
  readyState = 0;
  constructor(readonly url: string) {
    super();
    Socket.sockets.push(this);
  }
  send() {}
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close"));
  }
  frame(topic: string, data: unknown) {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ topic, data, ts: Date.now() }),
      }),
    );
  }
}

const symbol = "PERP_ETH_USDC";
function row(mark = 125, name = "ETH") {
  return {
    symbol: name,
    price: mark,
    perp_mark_price: mark,
    perp_index_price: 100,
    price_24h: 130,
    mark_price_24h: 100,
    volume_24h: 500,
    open_interest: 200,
    last_updated: Date.now() - 86_400_000,
  };
}
function Header() {
  const data = useTickerStream(symbol);
  const totals = useMarketsTotals();
  const connection = useMarketsStreamConnection();
  return (
    <header>
      {[
        data?.mark_price,
        data?.change,
        data?.["24h_amount"],
        data?.open_interest,
        totals?.total_oi,
        connection,
      ]
        .map((value) => value ?? "--")
        .join(" ")}
    </header>
  );
}
let epoch = Date.now();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime((epoch += 120_000));
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 400 })),
  );
  Socket.sockets = [];
});
afterEach(async () => {
  cleanup();
  await vi.dynamicImportSettled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
async function mount() {
  const view = render(
    <>
      <NativeRuntime />
      <Header />
    </>,
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(0);
  const socket = Socket.sockets[0];
  await act(async () => {
    socket.open();
    socket.frame("markets@all", [row()]);
    socket.frame("markets@totals", { total_oi: 400 });
  });
  return { socket, view, header: screen.getByRole("banner") };
}

it("keeps header figures through close, retry and open until replacement data", async () => {
  const { socket, header } = await mount();
  expect(header.textContent).toBe("125 0.25 500 2 400 open");
  act(() => socket.close());
  expect(header.textContent).toBe("125 0.25 500 2 400 closed");
  await advance(250);
  expect(header.textContent).toBe("125 0.25 500 2 400 connecting");
  const next = Socket.sockets[1];
  act(() => next.open());
  await advance(10_000);
  expect(header.textContent).toBe("125 0.25 500 2 400 open");
  act(() => next.frame("markets@all", [row(150)]));
  expect(header.textContent).toBe("150 0.5 500 2 400 open");
  act(() => next.frame("markets@totals", { total_oi: 800 }));
  expect(header.textContent).toBe("150 0.5 500 2 800 open");
});

it("a subscriber joining a closing socket cannot bypass its close event", async () => {
  const { socket, header } = await mount();
  socket.readyState = 2;
  const { result } = renderHook(() => useMarketsSnapshot());
  expect(Socket.sockets).toHaveLength(1);
  act(() => socket.close());
  expect(result.current[0].mark_price).toBe(125);
  expect(header.textContent).toBe("125 0.25 500 2 400 closed");
  expect(getNativeSnapshot().markets).toEqual([]);
});

it("expires the mark at its original deadline and the remaining figures at the disconnect bound", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(() => ({
    rows: useMarketsSnapshot(),
    prices: useRealtimePrices().prices,
  }));
  await advance(5_000);
  act(() => socket.close());
  await advance(24_999);
  expect(header.textContent).toBe("125 0.25 500 2 400 connecting");
  expect(result.current.prices.ETH).toBe(125);
  await advance(1);
  expect(result.current.prices.ETH).toBeUndefined();
  expect(header.textContent).toBe("-- -- 500 2 400 connecting");
  await advance(34_999);
  expect(result.current.rows).toHaveLength(1);
  expect(header.textContent).toBe("-- -- 500 2 400 connecting");
  await advance(1);
  expect(result.current.rows).toEqual([]);
  expect(header.textContent).toBe("-- -- -- -- -- connecting");
});

it("replaces the whole catalog and ignores a partial update and superseded socket", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(() => ({
    rows: useMarketsSnapshot(),
    eth: useMarketSnapshot("eth"),
  }));
  act(() => socket.close());
  await advance(250);
  const next = Socket.sockets[1];
  act(() => {
    next.open();
    applyMarketUpdate("ETH", row(200));
    socket.frame("markets@all", [row(300)]);
  });
  expect(header.textContent).toBe("125 0.25 500 2 400 open");
  act(() => next.frame("markets@all", [row(150, "BTC")]));
  expect(result.current.eth).toBeUndefined();
  expect(result.current.rows.map((item) => item.symbol)).toEqual(["BTC"]);
  expect(header.textContent).toBe("-- -- -- -- 400 open");
  await advance(59_750);
  expect(header.textContent).toBe("-- -- -- -- -- open");
  expect(result.current.rows[0].symbol).toBe("BTC");
  act(() => next.frame("markets@all", []));
  expect(result.current.rows).toEqual([]);
});

it("a second close cannot extend the catalog and a totals frame has its own lifetime", async () => {
  const { socket, header } = await mount();
  act(() => socket.close());
  await advance(10_000);
  const next = Socket.sockets[1];
  act(() => {
    next.open();
    next.frame("markets@totals", { total_oi: 800 });
    next.close();
  });
  await advance(49_999);
  expect(header.textContent).toBe("-- -- 500 2 800 connecting");
  await advance(1);
  expect(header.textContent).toBe("-- -- -- -- 800 connecting");
  await advance(10_000);
  expect(header.textContent).toBe("-- -- -- -- -- connecting");
});

function hide(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}
it.each(["before", "after", "never"])(
  "checks wall time when a suspended tab resumes (close %s sleep)",
  async (closed) => {
    const { socket, header } = await mount();
    act(() => {
      hide(true);
      if (closed === "before") socket.close();
      vi.setSystemTime(Date.now() + 3_600_000);
      if (closed === "after") socket.close();
      hide(false);
    });
    expect(header.textContent).toBe(
      "-- -- -- -- -- " + (closed === "never" ? "open" : "closed"),
    );
    expect(getNativeSnapshot().markets).toEqual([]);
  },
);

it("clears retained state and cancels retries on last unsubscribe", async () => {
  const { socket, view } = await mount();
  act(() => socket.close());
  view.unmount();
  await advance(1_000);
  expect(Socket.sockets).toHaveLength(1);
  const { result, unmount } = renderHook(() => ({
    rows: useMarketsSnapshot(),
    totals: useMarketsTotals(),
    eth: useMarketSnapshot("ETH"),
  }));
  expect(result.current).toEqual({ rows: [], totals: null, eth: undefined });
  const next = Socket.sockets[1];
  act(() => {
    next.open();
    next.frame("markets@all", [row(150)]);
  });
  unmount();
  await advance(1_000);
  expect(next.readyState).toBe(3);
  expect(Socket.sockets).toHaveLength(2);
});

function useOrderForm() {
  const entry = useNativeOrderEntry(
    { symbol, side: "BUY", order_type: "MARKET", order_quantity: 1 },
    2,
    () => {},
  );
  return { entry, mark: useMarkPrice(symbol).data };
}

it("keeps the order form unpriced at 10 and 40 seconds with a failed ticker until a new catalog arrives", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(useOrderForm);
  expect(result.current.mark).toBe(125);
  expect(result.current.entry.maxQty).toBeGreaterThan(0);
  await result.current.entry.helper.validate();
  const request = delayedTickers(1_000, true);
  act(() => socket.close());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  for (const interval of [10_000, 30_000]) {
    await advance(interval);
    expect(request).toHaveBeenCalled();
    expect(result.current.mark).toBeUndefined();
    expect(result.current.entry.maxQty).toBe(0);
    expect(result.current.entry.funding).toBeUndefined();
    expect(getNativeSnapshot().markets).toEqual([]);
    await expect(result.current.entry.helper.validate()).rejects.toThrow(
      /fresh quote/,
    );
  }
  expect(header.textContent).toBe("-- -- 500 2 400 connecting");
  const next = Socket.sockets[1];
  act(() => next.open());
  await expect(result.current.entry.helper.validate()).rejects.toThrow(
    /fresh quote/,
  );
  act(() => next.frame("markets@all", [row(150)]));
  expect(result.current.mark).toBe(150);
  await result.current.entry.helper.validate();
});

it("leaves live marks to the socket watchdog regardless of trade age", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(useOrderForm);
  const realtime = renderHook(() => useRealtimePrices());
  act(() =>
    socket.frame("markets@all", [
      { ...row(150), last_updated: Date.now() - 29_999 },
    ]),
  );
  await advance(30_001);
  expect(result.current.mark).toBe(150);
  expect(realtime.result.current.prices.ETH).toBe(150);
  expect(header.textContent).toBe("150 0.5 500 2 400 open");
  await result.current.entry.helper.validate();
  act(() => socket.frame("markets@all", [row(175)]));
  expect(result.current.mark).toBe(175);
  expect(header.textContent).toBe("175 0.75 500 2 400 open");
  await advance(60_000);
  expect(socket.readyState).toBe(3);
  expect(result.current.mark).toBeUndefined();
  expect(realtime.result.current.prices.ETH).toBeUndefined();
});

function stubTickers(
  read: (url: string, init: RequestInit) => Promise<Response>,
) {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    url.endsWith("/api/markets")
      ? Promise.resolve(Response.json({ markets: [] }))
      : read(url, init),
  );
}

function delayedTickers(delay: number, failed = false, updatedAt = Date.now()) {
  const started = Date.now();
  const request = vi.fn(
    (url: string, { signal }: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        if (!url.endsWith("/api/tickers"))
          return reject(new Error("Unexpected request"));
        const timer = setTimeout(
          () => {
            if (failed) return resolve(new Response(null, { status: 400 }));
            resolve(
              Response.json({
                success: true,
                data: [
                  {
                    symbol,
                    paxeerSymbol: "ETH",
                    mark_price: 150,
                    index_price: 100,
                    updated_at: updatedAt,
                    price_24h: 100,
                    "24h_close": 109,
                    "24h_volume": 300,
                    "24h_amount": 3,
                    open_interest: 100,
                  },
                ],
              }),
            );
          },
          started + delay - Date.now(),
        );
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      }),
  );
  stubTickers(request);
  return request;
}

it("validates a market order with a fresh ticker one second after close", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(useOrderForm);
  expect(result.current.mark).toBe(125);
  await advance(100);
  const request = delayedTickers(1_000);
  act(() => socket.close());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(999);
  expect(result.current.mark).toBeUndefined();
  expect(result.current.entry.maxQty).toBe(0);
  expect(header.textContent).toBe("125 0.25 500 2 400 connecting");
  await advance(1);
  expect(result.current.mark).toBe(150);
  expect(request).toHaveBeenCalledTimes(1);
  expect(getNativeSnapshot().markets[0].mark_price).toBe(150);
  expect(result.current.entry.maxQty).toBeGreaterThan(0);
  await result.current.entry.helper.validate();
  expect(header.textContent).toBe("150 0.5 500 2 400 connecting");
  stubTickers(async () => new Response(null, { status: 400 }));
  await advance(29_999);
  expect(result.current.mark).toBe(150);
  expect(header.textContent).toBe("150 0.5 500 2 400 connecting");
  await advance(1);
  expect(result.current.mark).toBeUndefined();
  expect(result.current.entry.maxQty).toBe(0);
  expect(header.textContent).toBe("-- -- 500 2 400 connecting");
  await expect(result.current.entry.helper.validate()).rejects.toThrow(
    /fresh quote/,
  );
});

it("keeps market orders priced at 10 and 40 seconds while tickers refresh", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(useOrderForm);
  const first = delayedTickers(1_000, false, Date.now() - 31_000);
  act(() => socket.close());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(10_000);
  expect(first).toHaveBeenCalledTimes(1);
  expect(result.current.mark).toBe(150);
  expect(result.current.entry.maxQty).toBeGreaterThan(0);
  await result.current.entry.helper.validate();
  expect(header.textContent).toBe("150 0.5 500 2 400 connecting");

  const next = Socket.sockets[1];
  act(() => next.open());
  await advance(5_000);
  const refresh = delayedTickers(1_000, false, Date.now() - 243_000);
  await advance(25_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  const receivedAt = getNativeSnapshot().markets[0].price_updated_at;
  expect(receivedAt).toBeGreaterThan(Date.now() - 20_000);
  expect(receivedAt).toBeLessThanOrEqual(Date.now());
  expect(result.current.mark).toBe(150);
  expect(result.current.entry.maxQty).toBeGreaterThan(0);
  await result.current.entry.helper.validate();
  expect(header.textContent).toBe("150 0.5 500 2 400 open");
  act(() => next.frame("markets@all", [row(175)]));
  expect(result.current.mark).toBe(175);
  expect(header.textContent).toBe("175 0.75 500 2 400 open");
});

it("uses a fresh chain quote when tickers fail during retention", async () => {
  const { socket, header } = await mount();
  const { result } = renderHook(useOrderForm);
  vi.mocked(readNativeChainMarkets).mockResolvedValueOnce([
    { symbol: "ETH", mark_price: 180, price_updated_at: Date.now() },
  ]);
  act(() => socket.close());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(result.current.mark).toBe(180);
  expect(header.textContent).toBe("180 0.8 500 2 400 closed");
  await result.current.entry.helper.validate();
  await advance(29_999);
  expect(result.current.mark).toBe(180);
  await advance(1);
  expect(result.current.mark).toBeUndefined();
  expect(header.textContent).toBe("-- -- 500 2 400 connecting");
  await expect(result.current.entry.helper.validate()).rejects.toThrow(
    /fresh quote/,
  );
});

it.each([false, true])(
  "bounds ticker reads across ten short closes and ignores late replies (failed %s)",
  async (failed) => {
    const { header } = await mount();
    const { result } = renderHook(useOrderForm);
    // Keep every retry inside the half-second gap, even at maximum backoff.
    vi.mocked(Math.random).mockReturnValue(0.001);
    const reads: number[] = [];
    const start = Date.now();
    for (let i = 0; i < 10; i++) {
      const request = delayedTickers(1_000, failed);
      act(() => Socket.sockets[i].close());
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      const count = request.mock.calls.length;
      for (const [url, init] of request.mock.calls) {
        expect(url.endsWith("/api/tickers")).toBe(true);
        expect(init.method).toBe("GET");
        reads.push(Date.now() - start);
      }
      await advance(500);
      const mark = 175 + i;
      const next = Socket.sockets[i + 1];
      act(() => {
        next.open();
        next.frame("markets@all", [row(mark)]);
      });
      expect(result.current.mark).toBe(mark);
      await advance(500);
      expect(result.current.mark).toBe(mark);
      expect(getNativeSnapshot().markets[0].mark_price).toBe(mark);
      expect(header.textContent?.split(" ")[0]).toBe(String(mark));
      await advance(5_000);
      expect(request).toHaveBeenCalledTimes(count);
    }
    expect(reads).toEqual(
      failed
        ? Array.from({ length: 10 }, (_, i) => i * 6_000)
        : [0, 18_000, 36_000, 54_000],
    );
  },
);

it.each([4000, 12000])(
  "uses a valid bootstrap after %i ms until the stream wins",
  async (delay) => {
    const request = delayedTickers(delay);
    const pending = readAuthenticatedFeedMarkets();
    render(
      <>
        <NativeRuntime />
        <Header />
      </>,
    );
    await advance(delay - 1);
    const header = screen.getByRole("banner");
    expect(header.textContent).toBe("-- -- -- -- -- connecting");
    await advance(1);
    await pending;
    expect(request).toHaveBeenCalledTimes(delay > 8000 ? 2 : 1);
    expect(header.textContent).toBe("150 0.5 300 1 -- connecting");
    const socket = Socket.sockets[0];
    act(() => {
      socket.open();
      socket.frame("markets@all", [row()]);
    });
    expect(header.textContent).toBe("125 0.25 500 2 -- open");
    act(() => socket.close());
    expect(header.textContent).toBe("125 0.25 500 2 -- closed");
    expect(getNativeSnapshot().markets).toEqual([]);
    await advance(10_000);
    expect(header.textContent).toBe("150 0.5 500 2 -- connecting");
    expect(getNativeSnapshot().markets[0].mark_price).toBe(150);
    expect(request).toHaveBeenCalledTimes(delay > 8000 ? 2 : 1);
  },
);

it.each([
  [4000, false],
  [12000, false],
  [4000, true],
] as const)(
  "does not let a late ticker replace the stream (%i ms, failed %s)",
  async (delay, failed) => {
    delayedTickers(delay, failed);
    const pending = readAuthenticatedFeedMarkets().catch(() => []);
    const { header, socket } = await mount();
    await advance(delay - 1);
    await advance(1);
    expect(await pending).toHaveLength(failed ? 0 : 1);
    expect(header.textContent).toBe("125 0.25 500 2 400 open");
    act(() => socket.close());
    expect(header.textContent).toBe("125 0.25 500 2 400 closed");
    expect(getNativeSnapshot().markets).toEqual([]);
  },
);

it("keeps a failed bootstrap empty and accepts the first stream frame", async () => {
  delayedTickers(4000, true);
  const pending = readAuthenticatedFeedMarkets().catch(() => []);
  render(
    <>
      <NativeRuntime />
      <Header />
    </>,
  );
  await advance(4_000);
  await pending;
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  const header = screen.getByRole("banner");
  expect(header.textContent).toBe("-- -- -- -- -- connecting");
  const socket = Socket.sockets[0];
  act(() => {
    socket.open();
    socket.frame("markets@all", [row()]);
  });
  expect(header.textContent).toBe("125 0.25 500 2 -- open");
});

it("confirms and clears a pause through the mounted ticker fallback without a reload", async () => {
  const { useMarketPause } =
    await import("../packages/paxeer-backend/src/marketPause");
  let stale = true;
  const read = vi.fn(async () =>
    Response.json({
      success: true,
      data: [
        {
          paxeerSymbol: "QUILL",
          symbol: "PERP_QUILL_USDC",
          price_stale: stale,
          mark_price: stale ? null : 25,
          updated_at: Date.now(),
        },
      ],
    }),
  );
  stubTickers(read);
  render(<NativeRuntime />);
  const { result } = renderHook(() => useMarketPause("PERP_QUILL_USDC"));
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(0);
  expect(result.current).toBeUndefined();
  await advance(2400);
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual({ since: null });
  stale = false;
  await advance(2400);
  expect(result.current).toBeUndefined();
  expect(getNativeSnapshot().markets).toContainEqual(
    expect.objectContaining({ symbol: "QUILL", mark_price: 25 }),
  );
});

it.each([true, false])(
  "bounds requests for a three-day pause over three minutes (live stream %s)",
  async (live) => {
    const { useMarketPause } =
      await import("../packages/paxeer-backend/src/marketPause");
    const reads: Record<string, number[]> = {};
    const start = Date.now();
    const symbol = "PERP_MELORA_USDC";
    let stale = true;
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      (reads[path] ??= []).push(Date.now() - start);
      if (path === "/api/markets")
        return Response.json({
          markets: [
            {
              symbol: "MELORA",
              last_updated: Date.now() - (stale ? 259200000 : 0),
            },
            { symbol: "VELORA", last_updated: Date.now() },
            { symbol: "NELORA", last_updated: Date.now() },
          ],
        });
      return Response.json({
        success: true,
        data: [
          {
            symbol,
            paxeerSymbol: "MELORA",
            updated_at: Date.now(),
            mark_price: 12,
          },
        ],
      });
    });
    render(<NativeRuntime />);
    const { result } = renderHook(() => useMarketPause(symbol));
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await advance(0);
    const socket = Socket.sockets[0];
    if (live) act(() => socket.open());
    for (let i = 1; i <= 180; i++) {
      await advance(1000);
      if (live)
        act(() =>
          socket.frame(
            "markets@all",
            ["MELORA", "VELORA", "NELORA"].map((name) => row(12, name)),
          ),
        );
      expect(!!result.current).toBe(i >= 2);
    }
    expect(Object.keys(reads).sort()).toEqual(["/api/markets", "/api/tickers"]);
    expect(reads["/api/markets"]).toEqual([
      0,
      ...Array.from({ length: 18 }, (_, i) => 2000 + i * 10000),
    ]);
    expect(reads["/api/tickers"]).toEqual(
      live ? [0] : Array.from({ length: 9 }, (_, i) => 20200 * i),
    );
    stale = false;
    await advance(2000);
    expect(result.current).toBeUndefined();
  },
);

// Replay one recorded market under the workspace's default symbol.
const recordedTicker = { ...capture.ticker, symbol, paxeerSymbol: "ETH" };
const recordedMarket = { ...capture.market, symbol: "ETH" };

function useWindowReadings() {
  const header = useTickerStream(symbol);
  const list = useMarketsStream().data?.find((item) => item.symbol === symbol);
  const ticker = useRealtimePrices().tickers.ETH;
  const snapshot = useMarketSnapshot("ETH");
  return {
    absolute: header?.["24h_change"],
    header: header?.change,
    list: list?.change,
    open: ticker?.["24h_open"],
    snapshot: snapshot?.change_24h,
  };
}

it("keeps the recorded mark change from the early header through the live list", async () => {
  vi.setSystemTime((epoch += 600_000));
  const mark_price_24h = 469.22857142381434;
  const request = vi.fn(async () =>
    Response.json({
      success: true,
      data: [{ ...recordedTicker, mark_price_24h, price_24h: 400 }],
    }),
  );
  stubTickers(request);
  const early = await loadEarlyMarket(symbol);
  expect(early?.change_24h?.toFixed(2)).toBe("-0.69");
  const [feed] = await readAuthenticatedFeedMarkets();
  render(<NativeRuntime />);
  const { result } = renderHook(useWindowReadings);
  const socket = Socket.sockets[0];
  await act(async () => {
    socket.open();
    socket.frame("markets@all", [recordedMarket]);
  });
  await advance(0);
  const change = recordedTicker.mark_price / mark_price_24h - 1;
  const expected = {
    absolute: recordedTicker.mark_price - mark_price_24h,
    header: change,
    list: change,
    open: mark_price_24h,
    snapshot: change * 100,
  };
  expect(feed.change_24h).toBeCloseTo(change * 100, 10);
  expect(result.current).toEqual(expected);
  await advance(5_000);
  act(() => socket.frame("markets@all", [recordedMarket]));
  expect(result.current).toEqual(expected);
  await advance(5_000);
  act(() =>
    socket.frame("markets@all", [{ ...recordedMarket, mark_price_24h: null }]),
  );
  expect(result.current).toEqual({
    absolute: undefined,
    header: undefined,
    list: undefined,
    open: null,
    snapshot: null,
  });
  expect((await loadEarlyMarket(symbol))?.change_24h).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("fills a running catalog from a late ticker and expires only the original receipt", async () => {
  vi.setSystemTime((epoch += 600_000));
  const { result } = renderHook(() => useRealtimePrices().tickers.ETH);
  const socket = Socket.sockets[0];
  const frame = { ...capture.frame, symbol: "ETH" };
  act(() => {
    socket.open();
    socket.frame("markets@all", [frame]);
  });
  expect(result.current["24h_open"]).toBeNull();
  stubTickers(async () =>
    Response.json({
      success: true,
      data: [{ ...recordedTicker, mark_price_24h: 470 }],
    }),
  );
  await act(async () => {
    const [feed] = await readAuthenticatedFeedMarkets();
    expect(feed.change_24h).toBeCloseTo(
      (recordedTicker.mark_price / 470 - 1) * 100,
    );
  });
  expect(result.current["24h_open"]).toBe(470);
  for (let i = 0; i < 5; i++) {
    await advance(50_000);
    act(() => socket.frame("markets@all", [frame]));
  }
  await advance(49_999);
  act(() => applyMarketUpdate(frame.symbol, frame));
  expect(result.current["24h_open"]).toBe(470);
  await advance(2);
  epoch = Date.now();
  expect(result.current["24h_open"]).toBeNull();
});

it("uses a frame's prior mark in a later ticker missing its window", async () => {
  const { result } = renderHook(() => useMarketSnapshot("ETH"));
  const socket = Socket.sockets[0];
  act(() => {
    socket.open();
    socket.frame("markets@all", [{ ...recordedMarket, mark_price_24h: 470 }]);
  });
  stubTickers(async () =>
    Response.json({
      success: true,
      data: [recordedTicker],
    }),
  );
  await act(async () => {
    const [feed] = await readAuthenticatedFeedMarkets();
    expect(feed.change_24h).toEqual(result.current?.change_24h);
  });
  expect(result.current?.change_24h).toBeCloseTo(
    (recordedTicker.mark_price / 470 - 1) * 100,
  );
});

it("a null ticker clears the retained mark even when the day price is populated", async () => {
  const { result } = renderHook(() => useMarketSnapshot(recordedMarket.symbol));
  const socket = Socket.sockets[0];
  act(() => {
    socket.open();
    socket.frame("markets@all", [{ ...recordedMarket, mark_price_24h: 470 }]);
  });
  expect(result.current?.mark_price_24h).toBe(470);
  stubTickers(async () =>
    Response.json({
      success: true,
      data: [{ ...recordedTicker, mark_price_24h: null }],
    }),
  );
  await act(async () => {
    const [feed] = await readAuthenticatedFeedMarkets();
    expect(feed.change_24h).toBeNull();
  });
  expect(result.current?.change_24h).toBeNull();
});

it("displays zero without a minus for a small negative percentage", async () => {
  const { socket } = await mount();
  const { result } = renderHook(() => useTickerStream(symbol));
  act(() =>
    socket.frame("markets@all", [{ ...row(99.999), mark_price_24h: 100 }]),
  );
  const value = render(
    <Numeral rule="percentages" showIdentifier>
      {result.current.change!}
    </Numeral>,
  );
  expect(value.container.textContent).toBe("0.00%");
});
