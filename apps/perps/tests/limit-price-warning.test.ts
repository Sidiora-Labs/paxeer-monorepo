import assert from "node:assert/strict";
import test from "node:test";
import {
  getLimitPriceWarning,
  getLimitPriceWarningMessage,
  LIMIT_PRICE_FAR_DISTANCE_PERCENT,
} from "../packages/hooks/src/limitPriceWarningRules";

test("classifies buy and sell limit prices against the live mark", () => {
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: "101",
      markPrice: 100,
    })?.crossing,
    true,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "SELL",
      orderPrice: "99",
      markPrice: 100,
    })?.crossing,
    true,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: "102",
      markPrice: 100,
    })?.far,
    false,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "SELL",
      orderPrice: "80",
      markPrice: 100,
    })?.far,
    false,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: String(
        100 * (1 + (LIMIT_PRICE_FAR_DISTANCE_PERCENT + 1) / 100),
      ),
      markPrice: 100,
    })?.far,
    true,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "SELL",
      orderPrice: "70",
      markPrice: 100,
    })?.far,
    true,
  );
});

test("marks a missing mark and leaves market orders unchanged", () => {
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: "100",
      markPrice: undefined,
    })?.unavailable,
    true,
  );
  assert.equal(
    getLimitPriceWarning({
      orderType: "MARKET",
      side: "BUY",
      orderPrice: "100",
      markPrice: 100,
    }),
    null,
  );
});

test("keeps the live mark in the warning calculation and combines crossing with far", () => {
  const warning = getLimitPriceWarning({
    orderType: "LIMIT",
    side: "BUY",
    orderPrice: "130",
    markPrice: 100,
  });
  assert.equal(warning?.crossing, true);
  assert.equal(warning?.far, true);
  assert.equal(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: "130",
      markPrice: 120,
    })?.distancePercent,
    8.333333333333332,
  );
});

test("chooses one far-first message and includes the immediate-fill warning", () => {
  const message = getLimitPriceWarningMessage(
    getLimitPriceWarning({
      orderType: "LIMIT",
      side: "BUY",
      orderPrice: "900",
      markPrice: 2.93,
    }),
    2,
  );
  assert.equal(message?.key, "farCrossing");
  assert.deepEqual(message?.values, {
    price: "900",
    markPrice: "2.93",
    distance: "30616.72",
  });
  assert.equal(
    getLimitPriceWarningMessage(
      getLimitPriceWarning({
        orderType: "LIMIT",
        side: "BUY",
        orderPrice: "101",
        markPrice: 100,
      }),
    )?.key,
    "crossing",
  );
  assert.equal(
    getLimitPriceWarningMessage(
      getLimitPriceWarning({
        orderType: "LIMIT",
        side: "BUY",
        orderPrice: "100",
        markPrice: undefined,
      }),
    )?.key,
    "unavailable",
  );
});
