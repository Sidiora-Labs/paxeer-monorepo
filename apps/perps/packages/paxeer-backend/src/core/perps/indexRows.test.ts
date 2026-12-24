import { describe, expect, it } from "vitest";
import { orderQuantities } from "./indexRows";

describe("orderQuantities", () => {
  it("uses the open remainder for an active partial fill", () => {
    const result = orderQuantities({
      sizeUsd: 5_000000000000000000n,
      triggerPrice: 1_000000000000000000n,
      remainingSize: 3_000000000000000000n,
      filledBase: 2_000000000000000000n,
      orderType: 0,
      filled: false,
    });
    expect(result.quantity).toBe(3);
    expect(result.executed).toBe(2);
  });
});
