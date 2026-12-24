import { describe, expect, it } from "vitest";
import { shouldShowGenericOrderFailureToast } from "./orderFailure";

describe("order failure notice", () => {
  it("shows an execution refusal even when a field error is still rendered", () => {
    expect(
      shouldShowGenericOrderFailureToast({
        success: false,
        message: "The wallet rejected the request",
      }),
    ).toBe(true);
  });

  it("does not show a notice when validation rejected before execution", () => {
    expect(
      shouldShowGenericOrderFailureToast({
        success: false,
      }),
    ).toBe(false);
  });
});
