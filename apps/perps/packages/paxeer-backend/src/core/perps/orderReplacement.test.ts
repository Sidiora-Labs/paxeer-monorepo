import { errorMessageForDisplay } from "../errors/classify";
import {
  planOrderReplacement,
  replacementAfterCancel,
} from "./orderReplacement";
import { describe, expect, it } from "vitest";

const existing = {
  active: true,
  isLong: true,
  orderType: 0,
  timeInForce: 3,
  reduceOnly: true,
  marketId: 7n,
  limitPrice: 2_400000000000000000n,
  triggerPrice: 0n,
  sizeBase: 10n * 10n ** 18n,
  filledBase: 3n * 10n ** 18n,
  leverage: 5n * 10n ** 18n,
  collateralToken: "0x0000000000000000000000000000000000000001" as const,
};

const market = {
  tickSize: 10000000000000000n,
  lotSize: 1000000000000000n,
  symbol: "PAX",
};
const partiallyFilled = {
  ...existing,
  sizeBase: 5n * 10n ** 18n,
  filledBase: 2n * 10n ** 18n,
};

const plan = (
  quantity: number,
  price = 2.3,
  availableCollateral = 0n,
  oldCollateralAmount = 10_000_000n,
) =>
  planOrderReplacement({
    existing,
    request: { quantity, price },
    market,
    availableCollateral,
    oldCollateralAmount,
    takerBps: 4.5,
  });

describe("planOrderReplacement", () => {
  it("places an increased quantity exactly as entered", () => {
    const replacement = plan(10);
    expect(replacement.quantity).toBe(10n * 10n ** 18n);
    expect(replacement.reduceOnly).toBe(true);
    expect(replacement.collateralAmount).toBe(0n);
  });

  it("places a reduced quantity exactly as entered", () => {
    expect(plan(3).quantity).toBe(3n * 10n ** 18n);
  });

  it("uses the still-open quantity for a price-only edit", () => {
    const next = planOrderReplacement({
      existing: partiallyFilled,
      request: { quantity: 3, price: 2.3 },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 5,
    });
    expect(next.filledQuantity).toBe(2n * 10n ** 18n);
    expect(next.quantity).toBe(3n * 10n ** 18n);
  });

  it("rejects an invalid price before cancellation can happen", () => {
    expect(() => plan(1, 2.305)).toThrow("price step");
  });

  it("rejects insufficient funds before cancellation can happen", () => {
    expect(() =>
      planOrderReplacement({
        existing: { ...existing, reduceOnly: false },
        request: { quantity: 7, price: 2.3 },
        market,
        availableCollateral: 0n,
        oldCollateralAmount: 0n,
        takerBps: 4.5,
      }),
    ).toThrow("not enough deposited");
  });

  it("shows the trader the reason of a refusal", () => {
    let shown = "";
    try {
      planOrderReplacement({
        existing: { ...existing, reduceOnly: false },
        request: { quantity: 7, price: 2.3 },
        market,
        availableCollateral: 0n,
        oldCollateralAmount: 0n,
        takerBps: 4.5,
      });
    } catch (error) {
      shown = errorMessageForDisplay(error);
    }
    expect(shown).toBe(
      "There is not enough deposited USDL for this change. Deposit first, or enter a smaller order.",
    );
  });

  it("reports a fill during cancellation and skips placement", () => {
    const result = replacementAfterCancel(plan(7), 4n * 10n ** 18n);
    expect(result.place).toBe(false);
    expect(result.filledDuringCancel).toBe(1n * 10n ** 18n);
  });

  it("keeps a failed placement retry on the placement step", () => {
    const result = replacementAfterCancel(plan(7), 3n * 10n ** 18n);
    expect(result.place).toBe(true);
  });

  it("aligns a non-lot notional the same way as a normal limit order", () => {
    const next = planOrderReplacement({
      existing,
      request: { quantity: 5, price: 2.937 },
      market: {
        tickSize: 1_000_000_000_000_000n,
        lotSize: 1n * 10n ** 18n,
        symbol: "PAX",
      },
      availableCollateral: 100_000_000n,
      oldCollateralAmount: 0n,
      takerBps: 5,
    });
    expect(next.quantity).toBe(5n * 10n ** 18n);
    expect(next.sizeUsd).toBe(14_685000000000000000n);
  });

  it("keeps edit calldata inputs unchanged when a limit trigger is omitted", () => {
    const withoutTrigger = planOrderReplacement({
      existing,
      request: { quantity: 7, price: 2.3 },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 4.5,
    });
    const withTrigger = planOrderReplacement({
      existing,
      request: { quantity: 7, price: 2.3, triggerPrice: 2.3 },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 4.5,
    });
    expect(withoutTrigger).toEqual(withTrigger);
  });

  it("keeps the existing stop trigger when the edit omits it", () => {
    const stop = {
      ...existing,
      orderType: 1,
      triggerPrice: 2_500000000000000000n,
    };
    const withoutTrigger = planOrderReplacement({
      existing: stop,
      request: { quantity: 7, price: 2.3 },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 4.5,
    });
    expect(withoutTrigger.triggerPrice).toBe(stop.triggerPrice);
  });

  it("keeps the existing stop trigger for null and empty edits", () => {
    const stop = {
      ...existing,
      orderType: 1,
      triggerPrice: 2_500000000000000000n,
    };
    for (const triggerPrice of [null, ""]) {
      const replacement = planOrderReplacement({
        existing: stop,
        request: { quantity: 7, price: 2.3, triggerPrice },
        market,
        availableCollateral: 0n,
        oldCollateralAmount: 10_000_000n,
        takerBps: 4.5,
      });
      expect(replacement.triggerPrice).toBe(stop.triggerPrice);
    }
  });

  it("uses a supplied stop trigger exactly as entered", () => {
    const replacement = planOrderReplacement({
      existing: {
        ...existing,
        orderType: 1,
        triggerPrice: 2_500000000000000000n,
      },
      request: { quantity: 7, price: 2.3, triggerPrice: "2.6" },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 4.5,
    });
    expect(replacement.triggerPrice).toBe(2_600000000000000000n);
  });

  it("always clears a trigger for a plain limit edit", () => {
    const replacement = planOrderReplacement({
      existing,
      request: { quantity: 7, price: 2.3, triggerPrice: 2.6 },
      market,
      availableCollateral: 0n,
      oldCollateralAmount: 10_000_000n,
      takerBps: 4.5,
    });
    expect(replacement.triggerPrice).toBe(0n);
  });
});
