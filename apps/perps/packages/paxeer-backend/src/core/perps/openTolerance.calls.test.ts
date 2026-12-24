import { describe, expect, it } from "vitest";
import { acceptablePrice } from "./calls";
import { openToleranceBps } from "./openTolerance";

describe("perps slippage bounds", () => {
  it.each([0.1, 0.5, 1, 2])(
    "applies %s percent to buy and sell bounds",
    (percent) => {
      const price = 1_000_000n;
      const bps = openToleranceBps(percent);
      expect(acceptablePrice(price, true, "open", bps)).toBe(
        (price * BigInt(10_000 + bps)) / 10_000n,
      );
      expect(acceptablePrice(price, false, "open", bps)).toBe(
        (price * BigInt(10_000 - bps)) / 10_000n,
      );
    },
  );
});
