import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { encodeFunctionData } from "viem";
import { OrderType } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";

process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://perps-gateway.invalid";

const { openToleranceBps } =
  require("../packages/paxeer-backend/src/core/perps/openTolerance") as typeof import("../packages/paxeer-backend/src/core/perps/openTolerance");
const { planOpen } =
  require("../packages/paxeer-backend/src/core/perps/positionWrites") as typeof import("../packages/paxeer-backend/src/core/perps/positionWrites");

const E18 = 10n ** 18n;
const openInput = {
  marketId: 0n,
  isLong: true,
  collateralAmount: 100_000_000n,
  leverage: 20n * E18,
  quote: { entryPrice: 95_000n * E18, sizeUsd: 2_000n * E18 },
};

async function theToleranceOfTheFormBoundsAnOpeningMarketOrder() {
  assert.equal(openToleranceBps(1), 100);
  assert.equal(openToleranceBps(0.5), 50);
  assert.equal(openToleranceBps(3), 300);
  assert.equal(openToleranceBps(0), 0);
  assert.equal(openToleranceBps(1.234), 123);
  assert.equal(openToleranceBps(1.236), 124);
  assert.equal(openToleranceBps(0.125), 13);
  for (const isLong of [true, false]) {
    const [call] = await planOpen({
      ...openInput,
      isLong,
      slippageBps: openToleranceBps(1),
    });
    assert.ok(call.functionName === "placeOrder");
    assert.equal(call.args[0].orderType, OrderType.MARKET);
    assert.equal(
      call.args[0].acceptablePrice,
      (openInput.quote.entryPrice * (isLong ? 10_100n : 9_900n)) / 10_000n,
    );
    assert.equal(
      call.args[0].acceptablePrice,
      (isLong ? 95_950n : 94_050n) * E18,
    );
    assert.ok(encodeFunctionData(call).startsWith("0x"));
  }
}

test(theToleranceOfTheFormBoundsAnOpeningMarketOrder);

async function anOrderWithoutAToleranceKeepsTheDefaultBound() {
  for (const isLong of [true, false]) {
    const [call] = await planOpen({ ...openInput, isLong });
    const [defaulted] = await planOpen({
      ...openInput,
      isLong,
      slippageBps: openToleranceBps(undefined),
    });
    assert.ok(call.functionName === "placeOrder");
    assert.ok(defaulted.functionName === "placeOrder");
    assert.equal(
      call.args[0].acceptablePrice,
      (openInput.quote.entryPrice * (isLong ? 10_050n : 9_950n)) / 10_000n,
    );
    assert.equal(
      defaulted.args[0].acceptablePrice,
      call.args[0].acceptablePrice,
    );
  }
}

test(anOrderWithoutAToleranceKeepsTheDefaultBound);

function aToleranceOutsideTheRangeOfTheFormIsRefused() {
  for (const value of [-0.001, 3.001, -Infinity, Infinity]) {
    assert.throws(() => openToleranceBps(value), {
      name: "Error",
      message: "Slippage tolerance must be between 0 and 3 percent.",
    });
  }
  for (const value of [undefined, null, NaN, "1", "invalid", true, {}, []]) {
    assert.equal(openToleranceBps(value), 50);
  }
}

test(aToleranceOutsideTheRangeOfTheFormIsRefused);

function theOrderRouteGivesTheToleranceToTheOpen() {
  const source = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeTrading.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /import\s*\{\s*openToleranceBps\s*\}\s*from\s*"\.\/core\/perps\/openTolerance"/,
  );
  const start = source.indexOf("const planned = planNativeOrder(");
  const end = source.indexOf("export async function cancelNativeOrder(", start);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const branch = source.slice(start, end);
  const conversion = branch.indexOf("const slippageBps =");
  const quote = branch.indexOf("takeNativeQuote(");
  const deposit = branch.indexOf("await nativeDeposit(");
  const open = branch.indexOf("await usePosition().openPosition(");
  assert.ok(conversion >= 0);
  assert.ok(quote > conversion);
  assert.ok(deposit > conversion);
  assert.ok(open > quote);
  assert.match(
    branch.slice(conversion, quote),
    /const slippageBps\s*=\s*planned\.type\s*===\s*"MARKET"\s*\?\s*openToleranceBps\(order\.slippage\)\s*:\s*undefined\s*;/,
  );
  assert.match(
    branch.slice(open),
    /openPosition\(\{[^}]*quote:\s*\{[^}]*\},\s*slippageBps,\s*\}\)/,
  );
}

test(theOrderRouteGivesTheToleranceToTheOpen);
