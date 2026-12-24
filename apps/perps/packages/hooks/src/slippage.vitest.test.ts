// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SLIPPAGE_PERCENT,
  SLIPPAGE_STORAGE_KEY,
  applyMarketSlippage,
  applyOpeningSlippage,
  getStoredSlippage,
  parseStoredSlippage,
} from "./slippage";

describe("stored market slippage", () => {
  beforeEach(() => window.localStorage.clear());

  it.each([
    [null, DEFAULT_SLIPPAGE_PERCENT],
    ["", DEFAULT_SLIPPAGE_PERCENT],
    ['""', DEFAULT_SLIPPAGE_PERCENT],
    ["text", DEFAULT_SLIPPAGE_PERCENT],
    ['"text"', DEFAULT_SLIPPAGE_PERCENT],
    ["-1", DEFAULT_SLIPPAGE_PERCENT],
    ["4", DEFAULT_SLIPPAGE_PERCENT],
    ["0.1", 0.1],
    ["1", 1],
    ["2", 2],
  ])("parses %s as %s", (stored, expected) => {
    expect(parseStoredSlippage(stored)).toBe(expected);
  });

  it("reads the current local-storage value", () => {
    window.localStorage.setItem(SLIPPAGE_STORAGE_KEY, "2");
    expect(getStoredSlippage()).toBe(2);
  });

  it.each([0.1, 1, 2])(
    "adds %s to every opening leg and leaves closing legs alone",
    (slippage) => {
      const orders = applyOpeningSlippage(
        [
          { reduce_only: true, id: "close" },
          { reduce_only: false, id: "open-1" },
          { reduce_only: false, id: "open-2" },
          { reduce_only: false, id: "open-3" },
        ],
        slippage,
      );
      expect(orders).toEqual([
        { reduce_only: true, id: "close" },
        { reduce_only: false, id: "open-1", slippage },
        { reduce_only: false, id: "open-2", slippage },
        { reduce_only: false, id: "open-3", slippage },
      ]);
    },
  );

  it("uses a changed storage value when the action is pressed", () => {
    window.localStorage.setItem(SLIPPAGE_STORAGE_KEY, "0.1");
    expect(getStoredSlippage()).toBe(0.1);
    window.localStorage.setItem(SLIPPAGE_STORAGE_KEY, "2");
    expect(getStoredSlippage()).toBe(2);
  });

  it("adds the current limit to a chart market order", () => {
    expect(applyMarketSlippage({ reduce_only: false }, 2)).toEqual({
      reduce_only: false,
      slippage: 2,
    });
  });
});
