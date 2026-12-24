import test from "node:test";
import assert from "node:assert/strict";
type NativeOrderModule =
  typeof import("../packages/paxeer-backend/src/nativeOrderPlan");
type PerpsConfigModule =
  typeof import("../packages/paxeer-backend/src/core/perps/config");
let nativeOrderModule: NativeOrderModule | undefined;
let perpsConfigModule: PerpsConfigModule | undefined;
async function nativeConfig(): Promise<{
  planNativeOrder: NativeOrderModule["planNativeOrder"];
  nativeOrderFunding: NativeOrderModule["nativeOrderFunding"];
  PERPS_MARKETS: PerpsConfigModule["PERPS_MARKETS"];
  COLLATERAL_TOKENS: PerpsConfigModule["COLLATERAL_TOKENS"];
}> {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://gateway.test";
  nativeOrderModule ??=
    await import("../packages/paxeer-backend/src/nativeOrderPlan");
  perpsConfigModule ??=
    await import("../packages/paxeer-backend/src/core/perps/config");
  return { ...nativeOrderModule, ...perpsConfigModule };
}
const order = {
  symbol: "PERP_ETH_USDC",
  side: "BUY",
  order_type: "MARKET",
  order_quantity: "0.01000001",
  order_price: "",
  trigger_price: "",
};
test("market form converts exact USD collateral and 18 decimal contract leverage", async () => {
  const { planNativeOrder, COLLATERAL_TOKENS } = await nativeConfig();
  const plan = planNativeOrder(order, 3000, 3);
  assert.equal(plan.collateralAmount, 10_000_010n);
  assert.equal(plan.leverage, 3_000_000_000_000_000_000n);
  assert.equal(plan.collateralToken, COLLATERAL_TOKENS.usdc.address);
  assert.equal(plan.sizeUsd, 30_000_030_000_000_000_000n);
});

function venueLots(sizeUsd: bigint, mark: bigint, lotSize: bigint) {
  return ((sizeUsd * 10n ** 18n) / mark / lotSize) * lotSize;
}

test("market sizing keeps five lots when the mark rises or falls", async () => {
  const { planNativeOrder } = await nativeConfig();
  const mark = 2_951_009_000_000_000_000n;
  const lotSize = 10n ** 18n;
  const plan = planNativeOrder(
    { ...order, symbol: "PAX", order_quantity: "5" },
    2.951009,
    3,
    lotSize,
  );
  assert.equal(
    venueLots(plan.sizeUsd, 2_951_391_000_000_000_000n, lotSize),
    5n * lotSize,
  );
  assert.equal(
    venueLots(plan.sizeUsd, mark - 1_000_000_000_000n, lotSize),
    5n * lotSize,
  );
  assert.equal(plan.requestedSizeUsd, 14_755_045_000_000_000_000n);
});

test("market sizing preserves sell direction and non-unit lots", async () => {
  const { planNativeOrder } = await nativeConfig();
  const lotSize = 100_000_000_000_000_000n;
  const plan = planNativeOrder(
    { ...order, symbol: "PAX", side: "SELL", order_quantity: "1.2" },
    2.951009,
    3,
    lotSize,
  );
  assert.equal(plan.isLong, false);
  assert.equal(
    venueLots(plan.sizeUsd, 2_951_391_000_000_000_000n, lotSize),
    1_200_000_000_000_000_000n,
  );
});

test("market buffer does not increase margin or fee funding", async () => {
  const { planNativeOrder, nativeOrderFunding } = await nativeConfig();
  const plan = planNativeOrder(
    { ...order, symbol: "PAX", order_quantity: "5" },
    2.951009,
    3,
    10n ** 18n,
  );
  assert.ok(plan.sizeUsd > plan.requestedSizeUsd);
  const funded = nativeOrderFunding(plan, 100, "0", 3, 0);
  const typed = nativeOrderFunding(
    { sizeUsd: plan.requestedSizeUsd },
    100,
    "0",
    3,
    0,
  );
  assert.deepEqual(funded, typed);
});
test("limit order uses entered price and rounds collateral down at token precision", async () => {
  const { planNativeOrder } = await nativeConfig();
  const plan = planNativeOrder(
    {
      ...order,
      order_type: "LIMIT",
      order_price: "2999.99",
      order_quantity: "0.1",
    },
    3000,
    10,
  );
  assert.equal(plan.collateralAmount, 29_999_900n);
  assert.equal(plan.triggerPrice, 2_999_990_000_000_000_000_000n);
});
test("limit orders refuse blank and zero prices instead of using the mark price", async () => {
  const { planNativeOrder } = await nativeConfig();
  for (const order_price of ["", "0"]) {
    assert.throws(
      () =>
        planNativeOrder(
          { ...order, order_type: "LIMIT", order_price },
          3000,
          3,
        ),
      /price must be positive/i,
    );
  }
});
test("native plans reject unsupported markets, sides, invalid size, missing prices and excessive leverage", async () => {
  const { planNativeOrder, PERPS_MARKETS } = await nativeConfig();
  const max = PERPS_MARKETS.find((m) => m.symbol === "ETH")!.maxLeverage;
  for (const [input, price, lev] of [
    [{ ...order, symbol: "PERP_UNKNOWN_USDC" }, 3000, 2],
    [{ ...order, side: "BAD" }, 3000, 2],
    [{ ...order, order_quantity: "0" }, 3000, 2],
    [order, Number.NaN, 2],
    [order, 3000, max + 1],
  ] as const)
    assert.throws(() => planNativeOrder(input, price, lev));
});
test("short orders preserve direction and explicit stop/limit triggers", async () => {
  const { planNativeOrder } = await nativeConfig();
  const plan = planNativeOrder(
    {
      ...order,
      side: "SELL",
      order_type: "STOP_LIMIT",
      order_price: "2900",
      trigger_price: "2950",
    },
    3000,
    2,
  );
  assert.equal(plan.isLong, false);
  assert.equal(plan.triggerPrice, 2950n * 10n ** 18n);
  assert.equal(plan.limitPrice, 2900n * 10n ** 18n);
});

test("unsupported order modes fail before a transaction can be prepared", async () => {
  const { planNativeOrder } = await nativeConfig();
  assert.throws(() =>
    planNativeOrder({ ...order, order_type: "TRAILING_STOP" }, 3000, 2),
  );
  assert.throws(() =>
    planNativeOrder(
      { ...order, reduce_only: true, order_type: "LIMIT", order_price: "3000" },
      3000,
      2,
    ),
  );
});

test("execution flags and collateral cannot be silently changed by the native bridge", async () => {
  const { planNativeOrder } = await nativeConfig();
  for (const input of [
    { ...order, order_type_ext: "IOC" },
    { ...order, visible_quantity: 0 },
    { ...order, collateral_token: "USDT" },
  ])
    assert.throws(() => planNativeOrder(input, 3000, 2));
});
