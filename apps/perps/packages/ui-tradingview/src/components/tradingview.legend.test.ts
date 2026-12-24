import { shouldRenderCustomSeriesLegend } from "./tradingview.legend";

describe("custom series legend", () => {
  it("uses the custom legend on mobile and TradingView's legend on desktop", () => {
    expect(shouldRenderCustomSeriesLegend(true, "BTC")).toBe(true);
    expect(shouldRenderCustomSeriesLegend(false, "BTC")).toBe(false);
    expect(shouldRenderCustomSeriesLegend(true, null)).toBe(false);
  });
});
