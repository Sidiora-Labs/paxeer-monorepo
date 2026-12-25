import { describe, expect, it } from "vitest";
import { getSharePositionSide } from "./shareButton.side";

describe("getSharePositionSide", () => {
  it.each([
    [{ side: "BUY", reduce_only: false }, "LONG"],
    [{ side: "SELL", reduce_only: false }, "SHORT"],
    [{ side: "SELL", reduce_only: true }, "LONG"],
    [{ side: "BUY", reduce_only: true }, "SHORT"],
  ])("maps %j to the represented position side", (order, expected) => {
    expect(getSharePositionSide(order)).toBe(expected);
  });
});
