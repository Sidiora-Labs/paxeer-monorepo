// @vitest-environment jsdom
import React from "react";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useOrderbookStream } from "../../../../../hooks/src/paxeer-network/useOrderbookStream";

const emit = vi.hoisted(() => vi.fn());
vi.mock("../../../../../hooks/src/paxeerNetworkContext", () => ({
  PaxeerNetworkContext: React.createContext({}),
}));
vi.mock("../../../../../hooks/src/useEventEmitter", () => ({
  useEventEmitter: () => ({ emit }),
}));
vi.mock("../../../../../hooks/src/useLocalStorage", () => ({
  useLocalStorage: () => [{}],
}));
vi.mock("../../../../../hooks/src/useWS", () => ({
  useWS: () => ({ subscribe: vi.fn(), onceSubscribe: vi.fn() }),
}));
vi.mock("../../../../../hooks/src/paxeer-network/useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({ ETH: () => 1 }),
}));
vi.mock("../../../../../hooks/src/paxeer-network/useMarkPrice", () => ({
  useMarkPrice: () => ({ data: 100 }),
}));
vi.mock("../../../../../hooks/src/paxeer-network/useTickerStream", () => ({
  useTickerStream: () => ({ "24h_close": 100 }),
}));

afterEach(() => {
  cleanup();
  emit.mockClear();
});

it.each([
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
    const { result } = renderHook(() =>
      useOrderbookStream("ETH", {
        asks: ask === undefined ? [] : [[ask, 1]],
        bids: bid === undefined ? [] : [[bid, 1]],
      }),
    );
    const [snapshot] = result.current;
    expect(snapshot.spread).toBe(spread);
    expect(snapshot.middlePrice?.[1]).toBe(middle);
    expect(emit.mock.calls[0][0]).toBe("orderbook:update");
    expect(emit.mock.calls[0][1].asks.at(-1)[0]).toBe(groupedAsk);
  },
);
