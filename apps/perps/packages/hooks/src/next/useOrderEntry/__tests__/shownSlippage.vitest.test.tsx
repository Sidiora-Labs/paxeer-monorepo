// @vitest-environment jsdom
import React, { useEffect } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({ sent: [] as any[], snapshot: null as any }));
vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getPreflightEndpointClients: () => [],
  getEndpointClients: () => [],
  getWalletClient: vi.fn(),
  getSubmissionClient: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/runtime", async (original) => ({
  ...(await original<any>()),
  getNativeSnapshot: () => H.snapshot,
  subscribeNativeSnapshot: () => () => {},
}));
vi.mock("@paxeer-network/paxeer-backend/nativeTrading", async (original) => ({
  ...(await original<any>()),
  prepareNativeQuote: vi.fn(async () => ({
    id: "quote",
    key: "",
    timestamp: Date.now(),
    quote: { entryPrice: 3n * 10n ** 18n, liquidationPrice: 0n, priceImpact: 0n },
  })),
  executeNativeOrder: vi.fn(async (order: any) => {
    H.sent.push(order);
    return { success: true, data: {}, timestamp: 0 };
  }),
}));

import { OrderSide, OrderType } from "@paxeer-network/types";
import { useOrderEntry } from "../useOrderEntry";
import { useOrderStore } from "../orderEntry.store";

const PAX = "PERP_PAX_USDC";
const BTC = "PERP_BTC_USDC";
let entry: any;

// The form is a child of the hook's component and writes the figure once.
function Form({ limit, write }: { limit: number; write: any }) {
  useEffect(() => {
    write("slippage", limit);
  }, [limit, write]);
  return null;
}
function Page({ symbol, limit }: { symbol: string; limit: number }) {
  entry = useOrderEntry(symbol, {
    initialOrder: { side: OrderSide.BUY, order_type: OrderType.MARKET },
  });
  return <Form limit={limit} write={entry.setValue} />;
}
const settle = () => act(async () => void (await Promise.resolve()));
async function press(order: Record<string, unknown> = {}) {
  await act(async () => entry.setValue("order_quantity", "5"));
  await act(async () => {
    await entry.submit({ resetOnSuccess: false, order });
  });
  return H.sent.at(-1).slippage;
}

beforeEach(() => {
  H.sent.length = 0;
  const { slippage: _dropped, ...rest } = useOrderStore.getState().entry as any;
  useOrderStore.setState({ entry: rest });
  H.snapshot = {
    address: "0x1111111111111111111111111111111111111111",
    chainId: 125,
    markets: [
      { symbol: "PAX", mark_price: 3 },
      { symbol: "BTC", mark_price: 50 },
    ],
    marketCatalog: [],
    positions: [],
    leverage: {},
    walletBalances: { USDC: "100000" },
    freeCollateral: 100000,
    feeTier: null,
  };
});
afterEach(cleanup);

it.each([0.1, 0.5, 1, 2])("sends the shown %s percent", async (limit) => {
  const view = render(<Page symbol={PAX} limit={limit} />);
  await settle();
  expect(await press()).toBe(limit);
  await act(async () => entry.reset());
  expect(await press()).toBe(limit);
  view.rerender(<Page symbol={BTC} limit={limit} />);
  await settle();
  expect(await press()).toBe(limit);
});

it("sends the figure of the press, whatever the entry holds by then", async () => {
  render(<Page symbol={PAX} limit={2} />);
  await settle();
  expect(await press({ slippage: 0.1 })).toBe(0.1);
});
