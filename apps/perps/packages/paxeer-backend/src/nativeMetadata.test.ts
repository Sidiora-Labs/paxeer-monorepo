import assert from "node:assert/strict";
import test from "node:test";
import { updateNativeSnapshot } from "./runtime";

test("late ETH catalog supplies the close and order lot", async () => {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "http://localhost";
  const { nativeSymbols } = await import("./nativeMetadata");
  const eth = () =>
    nativeSymbols().find((row) => row.symbol === "PERP_ETH_USDC")!;
  assert.equal(eth().base_min, 0);
  updateNativeSnapshot({
    marketCatalog: [
      {
        ...eth(),
        symbol: "ETH",
        name: "Ethereum",
        marketId: 1,
        lotSize: "100000000000000",
        tickSize: "10000000000000000",
        szDecimals: 4,
        pxDecimals: 2,
        maxLeverage: 20,
        enabled: true,
        listedAt: null,
        baseToken: "ETH",
        oracleSymbol: "ETH",
        tierClass: 0,
      },
    ],
  });
  assert.equal(eth().base_min, 0.0001);
  assert.equal(eth().base_tick, 0.0001);
});

test("native symbol validation skips an unavailable price band", async () => {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "http://localhost";
  const [{ nativeSymbols }, { LimitOrderCreator }] = await Promise.all([
    import("./nativeMetadata"),
    import("../../hooks/src/services/orderCreator/limitOrderCreator"),
  ]);
  const symbol = nativeSymbols().find((row) => row.symbol === "PERP_ETH_USDC");
  assert.ok(symbol);
  const errors = await new LimitOrderCreator().validate(
    {
      symbol: symbol.symbol,
      order_type: "LIMIT",
      side: "BUY",
      reduce_only: false,
      order_price: "2.5",
      order_quantity: "10",
    } as any,
    { symbol, markPrice: 2.95, maxQty: 100 },
  );
  assert.equal(errors.order_price, undefined);
});
