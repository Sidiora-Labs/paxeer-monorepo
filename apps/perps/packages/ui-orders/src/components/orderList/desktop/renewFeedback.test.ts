import { describe, expect, it } from "vitest";
import { getRenewOrderToast } from "./renewFeedback";

const order = {
  side: "BUY",
  symbol: "PAX-USDC",
  type: "LIMIT",
  quantity: "5",
};

describe("renew order feedback", () => {
  it("reports an accepted resting order", () => {
    expect(
      getRenewOrderToast(
        {
          success: true,
          data: { filled_quantity_known: true, filled_quantity: "0" },
        },
        order,
      ),
    ).toEqual({ key: "orders.toast.placed", quantity: "5" });
  });

  it("reports a returned refusal", () => {
    expect(
      getRenewOrderToast(
        { success: false, message: "PerpsSlippageExceeded" },
        order,
      ),
    ).toEqual({
      error: "Price moved beyond your slippage tolerance before execution.",
    });
  });

  it.each([
    ["5", "orders.toast.filled"],
    ["2", "orders.toast.filledQuantity"],
  ])("reports a %s-size fill", (filled, key) => {
    expect(
      getRenewOrderToast(
        {
          success: true,
          data: { filled_quantity_known: true, filled_quantity: filled },
        },
        { ...order, type: "MARKET" },
      ),
    ).toMatchObject({ key, filledQuantity: filled });
  });

  it("reports an unknown fill as sent", () => {
    expect(
      getRenewOrderToast(
        {
          success: true,
          data: { filled_quantity_known: false, filled_quantity: null },
        },
        { ...order, type: "MARKET" },
      ),
    ).toMatchObject({ key: "orders.toast.sent" });
  });

  it("classifies a wallet rejection and a sent timeout as readable errors", () => {
    expect(
      getRenewOrderToast(
        { success: false, message: "User rejected the request" },
        order,
      ).error,
    ).toContain("declined");
    expect(
      getRenewOrderToast(
        {
          success: false,
          message: `Transaction timed out (hash: 0x${"1".repeat(64)})`,
        },
        order,
      ).error,
    ).toContain("Sent, but not confirmed yet");
    expect(
      getRenewOrderToast(
        { success: false, message: "Insufficient balance to place this order" },
        order,
      ).error,
    ).toContain("doesn't have enough funds");
  });
});
