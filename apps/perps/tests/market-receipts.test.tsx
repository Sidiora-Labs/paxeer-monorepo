// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeRuntime } from "../packages/hooks/src/native/NativeRuntime";
import { useTickerStream } from "../packages/hooks/src/paxeer-network/useTickerStream";
import { useNativeOrderEntry } from "../packages/hooks/src/native/useNativeOrderEntry";
import { useMarkPrice } from "../packages/hooks/src/paxeer-network/useMarkPrice";
import { useRealtimePrices } from "../packages/paxeer-backend/src/hooks/perps/useRealtimePrices";

import { nativePositionRows } from "../packages/paxeer-backend/src/nativeClient";
import { marketPause } from "../packages/paxeer-backend/src/marketPause";
import { inferMarketPriceStatus } from "../packages/paxeer-backend/src/core/perps/marketPriceStatus";
// Only the marks, receipt times and wire timestamps are needed from these snapshots.
import { frames, rest } from "./market-receipts.json";
vi.mock(
  "@paxeer-network/paxeer-backend/core/perps/config",
  async (original) => {
    const config =
      await original<
        typeof import("../packages/paxeer-backend/src/core/perps/config")
      >();
    return {
      ...config,
      PERPS_MARKETS: config.PERPS_MARKETS.map((m) => ({
        ...m,
        symbol: "VORA" + m.marketId,
      })),
    };
  },
);
vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({}));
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
    positions: Array.from({ length: 18 }, (_, marketId) => ({
      marketId,
      isLong: true,
      positionId: String(marketId + 1),
      entryPrice: 10n ** 18n,
      sizeUsd: 10n ** 18n,
      collateralUsd: 10n ** 18n,
      leverage: 10n ** 18n,
      openedAt: "1",
    })),
    freeCollateral: 100000,
    maintenanceMarginUsd: null,
  };
  return { usePortfolioStats: () => portfolio };
});
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/useVault", () => ({}));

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
  frame(frame: (typeof frames)[number]["frame"]) {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(frame) }),
    );
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(frames[0].at);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.stubGlobal("WebSocket", Socket);
  Socket.sockets = [];
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith("/api/markets")
      ? Response.json(rest.markets)
      : new Response(null, { status: 400 }),
  );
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
  render(<NativeRuntime />);
  const views = frames[0].frame.data.map(({ symbol: name }) => {
    const symbol = "PERP_" + name + "_USDC";
    return renderHook(() => {
      const entry = useNativeOrderEntry(
        { symbol, side: "BUY", order_type: "MARKET", order_quantity: 1 },
        2,
        () => {},
      );
      return {
        entry,
        mark: useMarkPrice(symbol).data,
        header: useTickerStream(symbol)?.mark_price,
      };
    }).result;
  });
  const realtime = renderHook(() => useRealtimePrices()).result;
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(0);
  const socket = Socket.sockets[0];
  act(() => socket.open());
  return { socket, views, realtime };
}

type Views = Awaited<ReturnType<typeof mount>>["views"];

function checkPrices(views: Views, prices: number[]) {
  const positions = nativePositionRows();
  expect(views.map((v) => v.current.mark)).toEqual(prices);
  expect(views.map((v) => v.current.header)).toEqual(prices);
  expect(positions.map((p) => p.notional)).toEqual(prices);
  expect(positions.map((p) => p.unrealized_pnl)).toEqual(
    prices.map((price) => price - 1),
  );
  expect(views.every((v) => v.current.entry.maxQty > 0)).toBe(true);
}

function pausedSymbols() {
  return frames[0].frame.data
    .filter((row) => marketPause(row.symbol))
    .map((row) => row.symbol);
}

it("infers one stale price from the summary, independent of trade and ticker times", () => {
  vi.setSystemTime(rest.at);
  const statuses = [...inferMarketPriceStatus(rest.markets.markets)];
  expect(statuses.filter(([, row]) => row.price_stale === false)).toHaveLength(
    17,
  );
  expect(
    statuses.filter(([, row]) => row.price_stale).map(([name]) => name),
  ).toEqual(["VORA15"]);
});

it("keeps 17 markets open and values all 18 positions for three minutes", async () => {
  const { socket, views, realtime } = await mount();
  // Let the reader confirm the outlier twice before measuring the next 180 seconds.
  await advance(2000);
  const start = Date.now();
  let current = frames[0].frame;
  for (let second = 0; second < 180; second++) {
    const now = start + second * 1000;
    await advance(now - Date.now());
    const { frame, at } = frames[second % frames.length];
    current = { ...frame, ts: now - (at - frame.ts) };
    act(() => socket.frame(current));
    checkPrices(
      views,
      current.data.map((row) => row.perp_mark_price),
    );
    expect(pausedSymbols()).toEqual(["VORA15"]);
    expect(Object.keys(realtime.current.prices)).toHaveLength(18);
    expect(Object.keys(realtime.current.tickers)).toHaveLength(18);
  }
  await advance(1000);
  checkPrices(
    views,
    current.data.map((row) => row.perp_mark_price),
  );
  expect(pausedSymbols()).toEqual(["VORA15"]);
  for (const [i, row] of current.data.entries()) {
    if (!marketPause(row.symbol))
      await views[i].current.entry.helper.validate();
  }
}, 120_000);

it("renews from ticker receipts through a 40 second outage, expires at 30 seconds without an answer and recovers", async () => {
  const { socket, views } = await mount();
  act(() => socket.frame(frames[0].frame));
  await advance(rest.at - Date.now() - 1000);
  const receipts: number[] = [];
  let available = true;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/api/markets")) return Response.json(rest.markets);
    if (!available || !url.endsWith("/api/tickers"))
      return new Response(null, { status: 400 });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    receipts.push(Date.now());
    return Response.json(rest.tickers);
  });
  act(() => socket.close());
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await advance(999);
  expect(
    views.every(
      (v) => v.current.entry.maxQty === 0 && v.current.mark === undefined,
    ),
  ).toBe(true);
  const prices = frames[0].frame.data.map(
    ({ symbol }) =>
      rest.tickers.data.find((t) => t.paxeerSymbol === symbol)!.mark_price,
  );
  await advance(1);
  expect(receipts).toEqual([rest.at]);
  for (let second = 1; second <= 40; second++) {
    if (second > 1) await advance(1000);
    checkPrices(views, prices);
    expect(pausedSymbols()).toEqual(["VORA15"]);
  }
  expect(receipts).toHaveLength(2);
  available = false;
  await advance(receipts[1] + 29_999 - Date.now());
  checkPrices(views, prices);
  await advance(1);
  expect(
    views.every(
      (v) =>
        v.current.entry.maxQty === 0 &&
        v.current.mark === undefined &&
        v.current.header == null,
    ),
  ).toBe(true);
  expect(
    nativePositionRows().every(
      (p) => p.notional === undefined && p.unrealized_pnl === undefined,
    ),
  ).toBe(true);
  await expect(views[0].current.entry.helper.validate()).rejects.toThrow(
    /fresh quote/,
  );
  const next = Socket.sockets[1];
  const frame = frames[2].frame;
  act(() => {
    next.open();
    next.frame({ ...frame, ts: Date.now() });
  });
  checkPrices(
    views,
    frame.data.map((row) => row.perp_mark_price),
  );
  expect(pausedSymbols()).toEqual(["VORA15"]);
  await views[0].current.entry.helper.validate();
}, 60_000);
