import { describe, expect, it } from "vitest";
import { shouldShowGenericOrderFailureToast } from "./orderFailure";

describe("order failure notice", () => {
  it("does not add a generic notice when the form has a field explanation", () => {
    const getError = (key: "order_quantity" | "order_price") =>
      key === "order_quantity"
        ? "Insufficient balance to place this order"
        : "";

    expect(
      shouldShowGenericOrderFailureToast(
        { success: false, message: "request failed" },
        getError,
      ),
    ).toBe(false);
  });

  it("shows a generic notice when no field explains the refusal", () => {
    expect(
      shouldShowGenericOrderFailureToast(
        { success: false, message: "request failed" },
        () => "",
      ),
    ).toBe(true);
  });
});
