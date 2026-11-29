import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { formLeverage } from "../packages/paxeer-backend/src/core/perps/formLeverage";
import { getNativeSnapshot } from "../packages/paxeer-backend/src/runtime";

const earlier = {
  marketId: 3,
  leverage: "1000000000000000000",
  openedAt: "2026-11-28T10:00:00Z",
};
const later = {
  marketId: 3,
  leverage: "5000000000000000000",
  openedAt: "2026-11-28T11:00:00Z",
};
async function nativeFormInputs(context: TestContext) {
  const previousGateway = process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  context.after(() => {
    if (previousGateway === undefined)
      delete process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
    else process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = previousGateway;
  });
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://app.hyperpax.xyz";
  const { PERPS_MARKETS } =
    await import("../packages/paxeer-backend/src/core/perps/config");
  const { nativeFormLeverage, toTradingSymbol } =
    await import("../packages/paxeer-backend/src/nativeMetadata");
  const firstMarket = PERPS_MARKETS[0];
  return {
    nativeFormLeverage,
    symbol: toTradingSymbol(firstMarket.symbol),
    snapshot: {
      ...getNativeSnapshot(),
      leverage: {},
      positions: [{ ...earlier, marketId: firstMarket.marketId }],
    },
  };
}

async function theFormLeverageOfAMarketFollowsItsOpenPosition(
  context: TestContext,
) {
  assert.equal(formLeverage(undefined, [earlier], 3), 1);
  for (const rows of [
    [earlier, later],
    [later, earlier],
  ]) {
    assert.equal(formLeverage(undefined, rows, 3), 5);
    assert.equal(
      formLeverage(
        undefined,
        [...rows, { ...later, marketId: 4, leverage: "9000000000000000000" }],
        3,
      ),
      5,
    );
  }
  assert.equal(
    formLeverage(
      undefined,
      [{ ...earlier, leverage: "2500000000000000000" }],
      3,
    ),
    2.5,
  );
  assert.equal(
    formLeverage(
      undefined,
      [{ ...earlier, leverage: "2500099999999999999" }],
      3,
    ),
    2.5,
  );
  const sameTime = { ...later, openedAt: earlier.openedAt };
  assert.equal(formLeverage(undefined, [earlier, sameTime], 3), 5);
  assert.equal(formLeverage(undefined, [sameTime, earlier], 3), 1);
  const withoutTime = { marketId: 3, leverage: "9000000000000000000" };
  assert.equal(formLeverage(undefined, [withoutTime, earlier], 3), 1);
  assert.equal(formLeverage(undefined, [earlier, withoutTime], 3), 1);
  assert.equal(formLeverage(undefined, [withoutTime], 3), 9);
  assert.equal(
    formLeverage(
      undefined,
      [withoutTime, { ...earlier, openedAt: undefined }],
      3,
    ),
    1,
  );
  const { nativeFormLeverage, snapshot, symbol } =
    await nativeFormInputs(context);
  assert.equal(nativeFormLeverage(snapshot, symbol), 1);
}

test(theFormLeverageOfAMarketFollowsItsOpenPosition);

async function theFormLeverageKeepsAChosenValue(context: TestContext) {
  assert.equal(formLeverage(7, [earlier], 3), 7);
  assert.equal(formLeverage(1, [earlier], 3), 1);
  for (const chosen of [0, 0.5, NaN, Infinity])
    assert.equal(formLeverage(chosen, [earlier], 3), 1);
  const { nativeFormLeverage, snapshot, symbol } =
    await nativeFormInputs(context);
  const chosenSnapshot = { ...snapshot, leverage: { [symbol]: 7 } };
  assert.equal(nativeFormLeverage(chosenSnapshot, symbol), 7);
  assert.equal(nativeFormLeverage(snapshot, symbol, 4), 4);
  assert.equal(nativeFormLeverage(chosenSnapshot, symbol, 4), 7);
}

test(theFormLeverageKeepsAChosenValue);

async function theFormLeverageWithoutAPositionIsTheStartValue(
  context: TestContext,
) {
  assert.equal(formLeverage(undefined, [], 3), 2);
  assert.equal(formLeverage(undefined, [earlier], undefined), 2);
  assert.equal(formLeverage(undefined, [{ ...earlier, marketId: 4 }], 3), 2);
  for (const leverage of ["abc", "0", "500000000000000000", undefined])
    assert.equal(formLeverage(undefined, [{ ...earlier, leverage }], 3), 2);
  const { nativeFormLeverage, snapshot, symbol } =
    await nativeFormInputs(context);
  assert.equal(nativeFormLeverage(snapshot, "PERP_UNKNOWN_USDC"), 2);
  assert.equal(nativeFormLeverage({ ...snapshot, positions: [] }, symbol), 2);
}

test(theFormLeverageWithoutAPositionIsTheStartValue);

function theThreeLeverageReadsUseOneFunction() {
  const root = new URL("../../../", import.meta.url);
  for (const path of [
    "apps/perps/packages/hooks/src/native/useNativeOrderEntry.ts",
    "apps/perps/packages/paxeer-backend/src/nativeTrading.ts",
    "apps/perps/packages/paxeer-backend/src/nativeClient.ts",
  ]) {
    const source = readFileSync(new URL(path, root), "utf8");
    assert.match(source, /\bnativeFormLeverage\s*\(/, path);
    assert.ok(!source.includes("?? 2"), path);
  }
}

test(theThreeLeverageReadsUseOneFunction);
