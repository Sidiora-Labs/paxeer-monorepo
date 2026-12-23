import { resolveTickerMarkPrice } from "../tickerFallback";

describe("Xtrades ticker stream fallback", () => {
  it("recovers directly from REST when the socket never delivers", () => {
    expect(
      resolveTickerMarkPrice({
        streamFresh: false,
        restMarkPrice: 101,
      }),
    ).toBe(101);
  });

  it("refreshes from REST after the stream becomes stale", () => {
    expect(
      resolveTickerMarkPrice({
        streamFresh: false,
        streamMarkPrice: 99,
        restMarkPrice: 102,
      }),
    ).toBe(102);
  });

  it("takes over from a fresh stream without changing global mark precedence", () => {
    expect(
      resolveTickerMarkPrice({
        streamFresh: true,
        streamMarkPrice: 103,
        restMarkPrice: 102,
      }),
    ).toBe(103);
    expect(
      resolveTickerMarkPrice({
        globalMarkPrice: 104,
        streamFresh: true,
        streamMarkPrice: 103,
        restMarkPrice: 102,
      }),
    ).toBe(104);
  });
});
