import assert from "node:assert/strict";
import test from "node:test";

test("early market bootstrap selects the requested market without cross-market fallback", async () => {
  const { selectEarlyMarket, symbolFromLocation } =
    await import("../apps/web/src/native/earlyMarketBootstrap");
  const rows = [
    {
      symbol: "ETH",
      symbol_full: "PERP_ETH_USDC",
      mark_price: 3000,
    },
    {
      symbol: "BTC",
      symbol_full: "PERP_BTC_USDC",
      mark_price: 90000,
    },
  ] as any;
  assert.equal(
    symbolFromLocation("https://x.test/trade?symbol=perp_btc_usdc"),
    "PERP_BTC_USDC",
  );
  assert.equal(selectEarlyMarket(rows, "PERP_BTC_USDC")?.mark_price, 90000);
  assert.equal(selectEarlyMarket(rows, "PERP_SOL_USDC"), undefined);
});
