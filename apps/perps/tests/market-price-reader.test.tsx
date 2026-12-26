// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMarketsSnapshot } from "../packages/paxeer-backend/src/hooks/perps/useMarketsStream";
import {
  marketPause,
  hasStaleReadings,
} from "../packages/paxeer-backend/src/marketPause";
import { MarketPrice } from "../packages/ui/src/marketPause";
import { OrderEntrySubmitButton as Submit } from "../packages/ui-order-entry/src/components/OrderEntrySubmitButton";
import { OrderSide, OrderType } from "../packages/types/src";

const time = Date.parse("2026-05-04T12:34:00Z");
const old = time - 3 * 86400000;
const names = ["LUMEX", "VORIN", "ZELIQ"];
let socket: Socket;
class Socket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  constructor() {
    super();
    socket = this;
  }
  send() {}
  close() {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close"));
  }
  frame(flags: (boolean | null | undefined)[] = []) {
    const data = names.map((symbol, index) => ({
      symbol,
      last_updated: Date.now(),
      perp_mark_price: 12,
      price_stale: flags[index],
    }));
    this.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ topic: "markets@all", data }),
      }),
    );
  }
}

function Market() {
  useMarketsSnapshot();
  const symbol = "PERP_LUMEX_USDC";
  return (
    <>
      <MarketPrice symbol={symbol}>12</MarketPrice>
      <Submit
        buttonLabel="Submit"
        side={OrderSide.BUY}
        canTrade
        isMutating={false}
        onSubmit={() => {}}
        assetInfo={{
          symbol,
          side: OrderSide.BUY,
          orderType: OrderType.MARKET,
          quote: "USDC",
          canTrade: true,
          estLiqPrice: null,
          estLiqPriceDistance: null,
          estLeverage: null,
          currentLeverage: null,
          slippage: "1",
          dp: 2,
          estSlippage: null,
          setSlippage: () => {},
          disableFeatures: ["feesInfo", "slippageSetting"],
        }}
      />
    </>
  );
}

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
let lastPrice: number;
const requests: number[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(time);
  requests.length = 0;
  lastPrice = old;
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", async (url: string) => {
    expect(new URL(url).pathname).toBe("/api/markets");
    requests.push(Date.now() - time);
    return Response.json({
      markets: names.map((symbol, index) => ({
        symbol,
        last_updated: index === 0 ? lastPrice : time,
      })),
    });
  });
});
afterEach(async () => {
  cleanup();
  await advance(0);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("closes only the stale market through silent frames and reopens on the first fresh answer", async () => {
  render(<Market />);
  const button = screen.getByRole("button", {
    name: "Submit",
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  const frames = setInterval(() => {
    socket.frame([Date.now() % 2000 ? null : undefined]);
    for (const name of names.slice(1))
      expect(marketPause(name)).toBeUndefined();
  }, 1000);
  await advance(1999);
  expect(button.disabled).toBe(false);
  await advance(1);
  expect(button.disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain(
    "Paused since 2026-05-01 12:34:00 UTC",
  );
  expect(hasStaleReadings()).toBe(false);
  await advance(178000);
  expect(button.disabled).toBe(true);
  expect(requests).toEqual([
    0,
    ...Array.from({ length: 18 }, (_, i) => 2000 + i * 10000),
  ]);
  lastPrice = time;
  await advance(2000);
  expect(button.disabled).toBe(false);
  expect(screen.queryByRole("status")).toBeNull();
  clearInterval(frames);
});

it("survives a reconnect before and after confirmation and retires on explicit fresh frames", async () => {
  render(<Market />);
  const button = screen.getByRole("button", {
    name: "Submit",
  }) as HTMLButtonElement;
  const first = socket;
  await advance(500);
  act(() => first.close());
  await advance(500);
  expect(socket).not.toBe(first);
  act(() => socket.frame());
  await advance(1000);
  expect(button.disabled).toBe(true);
  const second = socket;
  act(() => second.close());
  expect(button.disabled).toBe(true);
  await advance(1000);
  expect(socket).not.toBe(second);
  act(() => socket.frame([null]));
  expect(button.disabled).toBe(true);
  act(() => socket.frame([false]));
  expect(button.disabled).toBe(false);
  expect(screen.queryByRole("status")).toBeNull();
  await advance(12000);
  expect(requests).toHaveLength(3);
  expect(button.disabled).toBe(false);
  act(() => socket.frame([false, false, false]));
  const count = requests.length;
  await advance(90000);
  expect(requests).toHaveLength(count);
  expect(button.disabled).toBe(false);
});
