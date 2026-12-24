import { describe, expect, it } from "vitest";
import { OrderType } from "@paxeer-network/types";
import { orders } from "@paxeer-network/i18n/locale/module/orders";
import {
  getOrderSuccessToastKey,
  getReceiptOrderToastKey,
  canStartOrderSubmit,
  successfulOrderFormReset,
} from "./orderFeedback";

describe("order feedback", () => {
  it.each([
    [OrderType.LIMIT, false, "orders.toast.placed"],
    [OrderType.MARKET, false, "orders.toast.filled"],
    [OrderType.MARKET, true, "orders.toast.reduceOnlyFilled"],
  ])(
    "selects the truthful success notice for %s",
    (order_type, reduce_only, key) => {
      expect(getOrderSuccessToastKey({ order_type, reduce_only })).toBe(key);
    },
  );

  it("keeps the requested notice wording", () => {
    expect(orders["orders.toast.placed"]).toBe(
      "{{side}} {{quantity}} {{market}} order placed.",
    );
    expect(orders["orders.toast.filled"]).toBe(
      "{{side}} {{quantity}} {{market}} filled.",
    );
    expect(orders["orders.toast.reduceOnlyFilled"]).toBe(
      "{{side}} {{quantity}} {{market}} reduce order filled.",
    );
    expect(orders["orders.toast.filledQuantity"]).toBe(
      "{{side}} {{filledQuantity}} of {{quantity}} {{market}} filled.",
    );
    expect(orders["orders.toast.nothingFilled"]).toBe(
      "{{side}} {{market}} nothing filled.",
    );
  });

  it("only clears quantity-derived fields after success", () => {
    expect(successfulOrderFormReset).toEqual({ order_quantity: "", total: "" });
  });

  it("does not define a refusal reset", () => {
    expect(successfulOrderFormReset).not.toHaveProperty("order_price");
    expect(successfulOrderFormReset).not.toHaveProperty("side");
    expect(successfulOrderFormReset).not.toHaveProperty("order_type");
  });

  it("blocks a second press while the first submit is running", () => {
    let inFlight = false;
    expect(canStartOrderSubmit(inFlight, false)).toBe(true);
    inFlight = true;
    expect(canStartOrderSubmit(inFlight, false)).toBe(false);
  });

  it.each([
    [
      { filled_quantity_known: true, filled_quantity: "5" },
      "orders.toast.filled",
    ],
    [
      { filled_quantity_known: true, filled_quantity: "4" },
      "orders.toast.filledQuantity",
    ],
    [
      { filled_quantity_known: true, filled_quantity: "0" },
      "orders.toast.filledQuantity",
    ],
    [
      { filled_quantity_known: false, filled_quantity: null },
      "orders.toast.sent",
    ],
  ])("uses receipt quantity state for %j", (receipt, key) => {
    expect(
      getReceiptOrderToastKey(
        { reduce_only: false, order_quantity: "5.0" },
        receipt,
      ),
    ).toBe(key);
  });
});
