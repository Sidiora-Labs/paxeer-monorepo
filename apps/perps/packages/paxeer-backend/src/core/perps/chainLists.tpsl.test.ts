import { describe, expect, it, vi } from "vitest";
vi.mock("../viem/clients", () => ({ getPublicClient: vi.fn() }));
vi.mock("./config", () => ({
  PERPS_MARKETS: [{ marketId: 0, symbol: "BTC" }],
  COLLATERAL_TOKENS: {
    usdl: { address: "0x0000000000000000000000000000000000000002" },
  },
}));

import { readChainOpenOrders, readChainOpenPositions } from "./chainLists";

const account = "0x0000000000000000000000000000000000000001" as const;
const wad = 10n ** 18n;
const position = [
  account,
  0n,
  true,
  1000n * wad,
  100n * wad,
  account,
  1n,
  2n * wad,
  1n,
  true,
];
const details = [
  10n,
  account,
  0n,
  true,
  5n * wad,
  1000n * wad,
  2n * wad,
  5n * wad,
  0n,
  0n,
  0n,
  12n * wad,
  8n * wad,
  1n,
];

function client(
  orderDetails: readonly unknown[],
  orderSummary: readonly unknown[] = [
    account,
    0n,
    false,
    0,
    0n,
    0n,
    0n,
    0n,
    account,
    0n,
    true,
  ],
  positionDetails: readonly unknown[] = details,
) {
  return {
    getBlockNumber: vi.fn(async () => 100n),
    readContract: vi.fn(async (call: any) => {
      const answers: Record<string, readonly unknown[]> = {
        getUserOrderIds: [1n],
        getUserPositionIds: [10n],
        getOrder: orderSummary,
        getOrderDetails: orderDetails,
        getPosition: position,
        getPositionDetails: positionDetails,
      };
      return answers[call.functionName];
    }),
  } as any;
}

describe("chain TP/SL rows", () => {
  it("carries both detail prices and clears a zero side", async () => {
    const first = await readChainOpenPositions(account, client(details, []));
    expect(first[0]).toMatchObject({
      takeProfitPrice: String(12n * wad),
      stopLossPrice: String(8n * wad),
    });
    const changed = [...details];
    changed[11] = 0n;
    const second = await readChainOpenPositions(
      account,
      client(changed, [], changed),
    );
    expect(second[0]).toMatchObject({
      takeProfitPrice: "0",
      stopLossPrice: String(8n * wad),
    });
  });

  it("uses the attached order base size and builds a positional child", async () => {
    const order = [
      10n,
      account,
      0n,
      false,
      2,
      1,
      0,
      true,
      0n,
      12n * wad,
      0n,
      1000n * wad,
      5n * wad,
      0n,
      5n * wad,
      0n,
      "0x",
      1n,
    ];
    const rows = await readChainOpenOrders(account, client(order));
    expect(rows[0]).toMatchObject({
      type: "TAKE_PROFIT",
      algo_type: "POSITIONAL_TP_SL",
      order_quantity: 5,
      price: 12,
      native_position_id: "10",
    });
    expect(rows[0].child_orders[0].algo_type).toBe("TAKE_PROFIT");
  });

  it("keeps a hand-placed limit row out of positional TP/SL", async () => {
    for (const isLong of [true, false]) {
      const order = [
        10n,
        account,
        0n,
        isLong,
        0,
        0,
        0,
        false,
        9n * wad,
        9n * wad,
        0n,
        900n * wad,
        100n * wad,
        0n,
        5n * wad,
        0n,
        "0x",
        1n,
      ];
      const rows = await readChainOpenOrders(account, client(order));
      expect(rows[0].algo_type).toBeUndefined();
      expect(rows[0].type).toBe("LIMIT");
      expect(rows[0].side).toBe(isLong ? "BUY" : "SELL");
      expect(rows[0].price).toBe(9);
      expect(rows[0].trigger_price).toBeUndefined();
      expect(rows[0].native_trigger_price).toBe(String(9n * wad));
    }
  });

  it("uses a stop-limit limit price and Market for stop-market", async () => {
    const stopLimit = [
      10n,
      account,
      0n,
      true,
      1,
      0,
      0,
      false,
      9n * wad,
      10n * wad,
      0n,
      900n * wad,
      100n * wad,
      0n,
      5n * wad,
      0n,
      "0x",
      1n,
    ];
    const stopMarket = [...stopLimit];
    stopMarket[4] = 5;
    stopMarket[8] = 0n;
    const first = await readChainOpenOrders(account, client(stopLimit));
    const second = await readChainOpenOrders(account, client(stopMarket));
    expect(first[0]).toMatchObject({ type: "STOP_LIMIT", price: 9 });
    expect(first[0].trigger_price).toBe(10);
    expect(second[0]).toMatchObject({ type: "STOP_MARKET", price: undefined });
    expect(second[0].trigger_price).toBe(10);
  });
});
