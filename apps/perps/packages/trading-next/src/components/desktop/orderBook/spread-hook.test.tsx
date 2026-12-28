// @vitest-environment jsdom
import React from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NativeWebSocket } from "../../../../../hooks/src/native/NativeWebSocket";
import { useOrderbookStream } from "../../../../../hooks/src/paxeer-network/useOrderbookStream";

const { emit, ws } = vi.hoisted(() => ({
  emit: vi.fn(),
  ws: { subscribe: vi.fn(), onceSubscribe: vi.fn() },
}));
vi.mock("../../../../../hooks/src/paxeerNetworkContext", () => ({
  PaxeerNetworkContext: React.createContext({}),
}));
vi.mock("../../../../../hooks/src/useEventEmitter", () => ({
  useEventEmitter: () => ({ emit }),
}));
vi.mock("../../../../../hooks/src/useLocalStorage", () => ({
  useLocalStorage: () => React.useState({}),
}));
vi.mock("../../../../../hooks/src/useWS", () => ({
  useWS: () => ws,
}));
vi.mock("../../../../../hooks/src/paxeer-network/useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({ ETH: () => 1, BTC: () => 1 }),
}));
vi.mock("../../../../../hooks/src/paxeer-network/useMarkPrice", () => ({
  useMarkPrice: () => ({ data: 100 }),
}));
vi.mock("../../../../../hooks/src/paxeer-network/useTickerStream", () => ({
  useTickerStream: () => ({ "24h_close": 100 }),
}));

vi.mock("@paxeer-network/paxeer-backend/nativeClient", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/runtime", () => ({
  subscribeNativeSnapshot: () => () => {},
  getNativeSnapshot: () => ({ markets: [] }),
}));
vi.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  nativeMarketRows: () => [],
  toNativeSymbol: (symbol: string) => symbol,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  {
    ask: undefined,
    bid: undefined,
    spread: "noOrders",
    middle: NaN,
    groupedAsk: NaN,
  },
  { ask: 101, bid: 99, spread: 2.0001, middle: 100, groupedAsk: 101 },
  { ask: 99, bid: 99, spread: 0, middle: 99, groupedAsk: 100 },
  { ask: 98, bid: 99, spread: null, middle: NaN, groupedAsk: 99 },
  { ask: NaN, bid: 99, spread: null, middle: NaN, groupedAsk: NaN },
  {
    ask: undefined,
    bid: 99,
    spread: "noSellers",
    middle: NaN,
    groupedAsk: NaN,
  },
  {
    ask: 101,
    bid: undefined,
    spread: "noBuyers",
    middle: NaN,
    groupedAsk: 101,
  },
])(
  "keeps the displayed spread and median honest for $ask / $bid",
  ({ ask, bid, spread, middle, groupedAsk }) => {
    const { result } = renderHook(() => useOrderbookStream("ETH"));
    expect(result.current[0].spread).toBeNull();
    act(() =>
      sendSnapshot({
        asks: ask === undefined ? [] : [[ask, 1]],
        bids: bid === undefined ? [] : [[bid, 1]],
      }),
    );
    const [snapshot] = result.current;
    expect(result.current[1].isLoading).toBe(false);
    expect(snapshot.spread).toBe(spread);
    expect(snapshot.middlePrice?.[1]).toBe(middle);
    expect(emit.mock.calls.at(-1)![0]).toBe("orderbook:update");
    expect(emit.mock.calls.at(-1)![1].asks.at(-1)[0]).toBe(groupedAsk);
  },
);

const both = { asks: [[101, 1]], bids: [[99, 1]] };
const live = () => ws.subscribe.mock.calls.at(-1)![1];
const request = () => ws.onceSubscribe.mock.calls.at(-1)![1];
function sendSnapshot(rows = both, symbol = "ETH", ts = 10) {
  live().onMessage({ data: { symbol, ...rows, snapshot: true, ts } });
}

it("keeps the dash through an early delta until the request supplies the book", () => {
  const { result } = renderHook(() => useOrderbookStream("ETH"));
  expect(result.current[1].isLoading).toBe(true);
  act(() =>
    live().onMessage({
      data: { symbol: "ETH", asks: [[102, 1]], bids: [], ts: 11, prevTs: 10 },
    }),
  );
  expect(result.current[0].spread).toBeNull();
  expect(result.current[0].middlePrice?.[1]).toBeNaN();
  expect(result.current[1].isLoading).toBe(true);
  act(() => request().onMessage({ data: { symbol: "ETH", ...both, ts: 11 } }));
  expect(result.current[1].isLoading).toBe(false);
  expect(result.current[0].spread).toBe(2.0001);
  expect(result.current[0].middlePrice?.[1]).toBe(100);
  act(() =>
    live().onMessage({
      data: { symbol: "ETH", asks: [], bids: [[99, 0]], ts: 12, prevTs: 11 },
    }),
  );
  expect(result.current[0].spread).toBe("noBuyers");
});

it("never renders the previous market, even before effect cleanup or on a late reply", () => {
  const frames: unknown[] = [];
  const { result, rerender } = renderHook(
    (symbol) => {
      const book = useOrderbookStream(symbol);
      frames.push(book[0].spread);
      return book;
    },
    { initialProps: "ETH" },
  );
  const old = request();
  act(() => sendSnapshot());
  frames.length = 0;
  rerender("BTC");
  act(() => old.onMessage({ data: { symbol: "ETH", ...both, ts: 20 } }));
  expect(frames).toEqual(frames.map(() => null));
  expect(result.current[1].isLoading).toBe(true);
  expect(result.current[0].middlePrice?.[1]).toBeNaN();
  act(() => sendSnapshot({ asks: [], bids: [] }, "BTC"));
  expect(result.current[0].spread).toBe("noOrders");
  rerender("ETH");
  act(() => old.onMessage({ data: { symbol: "ETH", ...both, ts: 21 } }));
  expect(result.current[0].spread).toBeNull();
});

it("regroups locally without making an unread book ready or refetching a full one", () => {
  const { result } = renderHook(() => useOrderbookStream("ETH"));
  act(() => result.current[1].onDepthChange!(1));
  expect(result.current[0].spread).toBeNull();
  act(() => sendSnapshot());
  act(() => result.current[1].onDepthChange!(10));
  expect(result.current[0].spread).toBe(20.0001);
  expect(result.current[1].isLoading).toBe(false);
  expect(ws.subscribe).toHaveBeenCalledTimes(1);
  expect(ws.onceSubscribe).toHaveBeenCalledTimes(1);
});

it("retains rows through a silent reconnect and waits for its full book", () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useOrderbookStream("ETH"));
  const pending = request();
  act(() => sendSnapshot());
  const rows = result.current[0];
  emit.mockClear();
  act(() => live().onClose());
  expect(result.current[1].isLoading).toBe(true);
  expect(result.current[0].spread).toBeNull();
  expect(result.current[0].middlePrice?.[1]).toBeNaN();
  act(() => {
    pending.onMessage({ data: { ...both, symbol: "ETH", ts: 10 } });
    live().onMessage({ data: { ...both, symbol: "ETH", prevTs: 10, ts: 11 } });
    vi.advanceTimersByTime(15000);
  });
  expect(result.current[1].showLoading).toBe(true);
  expect(result.current[0].spread).toBeNull();
  expect(result.current[0].asks).toEqual(rows.asks);
  expect(result.current[0].bids).toEqual(rows.bids);
  expect(emit).not.toHaveBeenCalled();
  act(() => sendSnapshot({ asks: [], bids: [[100, 1]] }, "ETH", 20));
  expect(result.current[0].spread).toBe("noSellers");
  expect(result.current[1].isLoading).toBe(false);
  expect(result.current[1].showLoading).toBe(false);
});

it("never flashes the veil when the new snapshot arrives within two seconds", () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useOrderbookStream("ETH"));
  expect(result.current[1].showLoading).toBe(true);
  act(() => sendSnapshot());
  act(() => live().onClose());
  act(() => vi.advanceTimersByTime(1999));
  expect(result.current[1].showLoading).toBe(false);
  act(() => sendSnapshot());
  act(() => vi.advanceTimersByTime(2000));
  expect(result.current[1].showLoading).toBe(false);
  expect(result.current[0].spread).toBe(2.0001);
});

it("asks again on the replacement socket and stays veiled when it opens silently", async () => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_PERPS_GATEWAY_URL", "https://gateway.test");
  vi.stubEnv("NEXT_PUBLIC_DISABLE_REALTIME_FOR_RENDER", "0");
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    send = vi.fn();
    constructor() {
      super();
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new CloseEvent("close"));
    }
    book(data: typeof both) {
      this.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            topic: "ETH@perp_orderbook",
            data,
            ts: Date.now(),
          }),
        }),
      );
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  const native = new NativeWebSocket();
  ws.subscribe.mockImplementationOnce(native.subscribe.bind(native));
  ws.onceSubscribe.mockImplementationOnce(native.onceSubscribe.bind(native));
  const { result, unmount } = renderHook(() => useOrderbookStream("ETH"));
  await act(async () => {});
  act(() => {
    sockets[0].open();
    sockets[0].book(both);
  });
  expect(result.current[0].spread).toBe(2.0001);
  act(() => sockets[0].close());
  act(() => vi.advanceTimersByTime(500));
  act(() => sockets[1].open());
  expect(sockets[1].send).toHaveBeenCalledWith(
    JSON.stringify({ event: "subscribe", topic: "ETH@perp_orderbook" }),
  );
  act(() => vi.advanceTimersByTime(15000));
  expect(result.current[0].spread).toBeNull();
  expect(result.current[1].showLoading).toBe(true);
  expect(result.current[0].bids?.[0][0]).toBe(99);
  act(() => sockets[1].book({ asks: [], bids: [] }));
  expect(result.current[0].spread).toBe("noOrders");
  expect(result.current[1].showLoading).toBe(false);
  unmount();
  vi.advanceTimersByTime(15000);
});
