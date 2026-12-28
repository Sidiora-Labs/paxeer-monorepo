// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OrderSide } from "@paxeer-network/types";
import { updateNativeSnapshot } from "@paxeer-network/paxeer-backend/runtime";
import { subscribeNativeOrderbook } from "@paxeer-network/paxeer-backend/hooks/perps/useSidPaxMarketStream";
import { usePriceGap } from "./usePriceGap";

vi.mock(
  "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream",
  () => ({}),
);
vi.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  toNativeSymbol: (symbol: string) => symbol.split("_")[1],
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("observes ungrouped prices without opening or retaining a stream", async () => {
  vi.useFakeTimers();
  const sockets: EventTarget[] = [];
  vi.stubGlobal(
    "WebSocket",
    class extends EventTarget {
      constructor() {
        super();
        sockets.push(this);
      }
      close() {}
    },
  );
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  updateNativeSnapshot({
    markets: [
      {
        symbol: "BTC",
        mark_price: null,
        index_price: 100,
        price_updated_at: Date.now(),
      },
      {
        symbol: "ETH",
        mark_price: 100,
        index_price: 100,
        price_updated_at: Date.now(),
      },
    ],
  });
  const { result, rerender } = renderHook(
    ({ symbol, side }) => usePriceGap(symbol, side, null),
    { initialProps: { symbol: "PERP_BTC_USDC", side: OrderSide.BUY } },
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(result.current).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect(sockets).toHaveLength(0);

  // The regular order book opens the stream.
  const release = subscribeNativeOrderbook("BTC", () => {});
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(sockets).toHaveLength(1);
  function frame(asks: number[], bids: number[]) {
    const levels = (prices: number[]) => prices.map((p) => [p, 2]);
    act(() => {
      sockets[0].dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            topic: "BTC@perp_orderbook",
            data: { asks: levels(asks), bids: levels(bids) },
          }),
        }),
      );
    });
  }
  frame([110, 102.01], [90, 98.4]);
  expect(result.current).toMatchObject({ percent: "2.1", above: true });
  rerender({ symbol: "PERP_BTC_USDC", side: OrderSide.SELL });
  expect(result.current).toMatchObject({ percent: "1.6", above: false });
  rerender({ symbol: "PERP_ETH_USDC", side: OrderSide.SELL });
  expect(result.current).toBeNull();
  rerender({ symbol: "PERP_BTC_USDC", side: OrderSide.SELL });
  frame([], []);
  expect(result.current).toBeNull();
  frame([], [95]);
  expect(result.current?.percent).toBe("5.0");
  release();
  act(() => {
    vi.advanceTimersByTime(15000);
  });
  expect(result.current).toBeNull();
  expect(sockets).toHaveLength(1);
  expect(fetch).not.toHaveBeenCalled();
});
