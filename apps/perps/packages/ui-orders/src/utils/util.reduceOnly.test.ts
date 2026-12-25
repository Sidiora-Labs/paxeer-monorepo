import { describe, expect, it, vi } from "vitest";

vi.mock("@paxeer-network/hooks", () => ({ utils: {} }));
vi.mock("@paxeer-network/i18n", () => ({
  i18n: {
    t: (key: string) =>
      ({
        "orderEntry.orderType.limit": "Limit",
        "orderEntry.orderType.stopLimit": "Stop limit",
        "orderEntry.reduceOnly": "Reduce only",
      })[key] ?? key,
  },
}));
vi.mock("@paxeer-network/types", () => ({
  MarginMode: { ISOLATED: "ISOLATED", CROSS: "CROSS" },
  OrderSide: { BUY: "BUY", SELL: "SELL" },
  AlgoOrderRootType: {
    STOP: "STOP",
    POSITIONAL_TP_SL: "POSITIONAL_TP_SL",
    TRAILING_STOP: "TRAILING_STOP",
  },
  AlgoOrderType: { STOP_LOSS: "STOP_LOSS", TAKE_PROFIT: "TAKE_PROFIT" },
  OrderStatus: { CANCELLED: "CANCELLED" },
  OrderType: {
    LIMIT: "LIMIT",
    MARKET: "MARKET",
    STOP_LIMIT: "STOP_LIMIT",
    STOP_MARKET: "STOP_MARKET",
    POST_ONLY: "POST_ONLY",
    IOC: "IOC",
    FOK: "FOK",
    ASK: "ASK",
    BID: "BID",
  },
}));
vi.mock("@paxeer-network/utils", () => ({
  isPositionalTPSL: () => false,
  getTPSLLeg: () => undefined,
  getTPSLQuantity: () => undefined,
  isEntirePositionTPSL: () => false,
  Decimal: class Decimal {},
  commifyOptional: (value: unknown) => String(value ?? "--"),
  formatSymbol: (value: string) => value,
}));

const { parseBadgesFor, replacementNotice } = await import("./util");

const order = (reduce_only?: boolean | null) => ({
  type: "LIMIT",
  ...(reduce_only === undefined ? {} : { reduce_only }),
});

describe("pending reduce-only badges", () => {
  it("adds one reduce-only badge for a known pending close", () => {
    const badges = parseBadgesFor(order(true), { pending: true });

    expect(badges?.filter((badge) => badge === "Reduce only")).toHaveLength(1);
  });

  it.each([false, null, undefined])(
    "does not label an order when reduce_only is %s",
    (reduce_only) => {
      const badges = parseBadgesFor(order(reduce_only), { pending: true });

      expect(badges?.includes("Reduce only")).toBe(false);
      expect(badges).toContain("Limit");
    },
  );

  it("does not label history or filled rows", () => {
    expect(parseBadgesFor(order(true))).not.toContain("Reduce only");
  });

  it("leaves attached take-profit and stop-loss rows unchanged", () => {
    for (const algo_type of ["TAKE_PROFIT", "STOP_LOSS"]) {
      expect(
        parseBadgesFor(
          {
            type: "LIMIT",
            algo_type,
            parent_algo_type: "POSITIONAL_TP_SL",
            reduce_only: true,
          },
          { pending: true },
        ),
      ).not.toContain("Reduce only");
    }
  });

  it("prints stop limit for native and algo stop rows", () => {
    expect(parseBadgesFor({ type: "STOP_LIMIT" })).toContain("Stop limit");
    expect(parseBadgesFor({ type: "LIMIT", algo_type: "STOP" })).toContain(
      "Stop limit",
    );
  });

  it("builds the confirmed replacement notice with a trigger", () => {
    expect(
      replacementNotice(
        {
          type: "STOP_LIMIT",
          side: "BUY",
          symbol: "PERP_PAX_USDL",
          trigger_price: 3.6,
        },
        { quantity: 7, price: 3.65 },
      ),
    ).toEqual({
      key: "orders.editOrder.updatedStop",
      values: {
        side: "common.buy",
        quantity: "7",
        market: "PERP_PAX_USDL",
        price: "3.65",
        trigger: "3.6",
      },
    });
  });

  it("does not use a market trigger as the replacement price", () => {
    expect(
      replacementNotice(
        {
          type: "MARKET",
          side: "BUY",
          symbol: "PERP_PAX_USDL",
          trigger_price: 3.6,
        },
        { quantity: 7, price: "Market" },
      ),
    ).toEqual({
      key: "orders.editOrder.updated",
      values: {
        side: "common.buy",
        quantity: "7",
        market: "PERP_PAX_USDL",
        price: "Market",
      },
    });
  });
});
