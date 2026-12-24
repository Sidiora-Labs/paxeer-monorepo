import { describe, expect, it } from "vitest";
import { buildPositionCloseRequest } from "./positionCloseRequest";

describe("position close slippage", () => {
  it.each([undefined, 0.1, 1, 2])(
    "keeps %s as a percent until native trading converts it",
    (slippage) => {
      const request = buildPositionCloseRequest(
        { order_quantity: "2" },
        { position_qty: 2, position_id: "position-1" } as any,
        slippage,
      );
      expect(request.slippage).toBe(slippage);
      expect(request.native_close_all).toBe(true);
    },
  );
});
