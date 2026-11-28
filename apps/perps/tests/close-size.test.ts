import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import {
  planCloseSize,
  type CloseSizeInput,
} from "../packages/paxeer-backend/src/core/perps/closeSize";
import { positionDetailFields } from "../packages/paxeer-backend/src/core/perps/positionDetails";
import {
  getNativeSnapshot,
  updateNativeSnapshot,
} from "../packages/paxeer-backend/src/runtime";

const UNIT = 10n ** 18n;
const setOne = {
  sizeBase: 10n * UNIT,
  sizeUsdAtMark: 20_000n * UNIT,
  lotSize: 100_000_000_000_000n,
};
const setTwo = {
  sizeBase: 5_000n * UNIT,
  sizeUsdAtMark: 100n * UNIT,
  lotSize: UNIT,
};
const setThree = {
  sizeBase: 7_000_000_000_000_000n,
  sizeUsdAtMark: 8_641_975_238_641_975_238n,
  lotSize: 1_000_000_000_000_000n,
};

function aQuantityOfTheWholeSizeClosesTheWholePosition() {
  for (const quantity of [
    10n * UNIT,
    10_000_000_010_000_000_000n,
    9_999_999_990_000_000_001n,
  ])
    assert.deepEqual(planCloseSize({ ...setOne, quantity }), { whole: true });
}

test(aQuantityOfTheWholeSizeClosesTheWholePosition);

function aQuantityAboveThePositionIsRefused() {
  assert.throws(
    () => planCloseSize({ ...setOne, quantity: 10_000_000_010_000_000_001n }),
    { message: "Close quantity exceeds this position." },
  );
}

test(aQuantityAboveThePositionIsRefused);

function aPartIsSizedAtTheMarkOfTheReadWithHalfALot() {
  for (const [quantity, targetBase, closeSizeUsd] of [
    [4n * UNIT, 4n * UNIT, 8_000_100_000_000_000_000_000n],
    [setOne.lotSize, setOne.lotSize, 300_000_000_000_000_000n],
    [
      9_999_999_990_000_000_000n,
      9_999_900_000_000_000_000n,
      19_999_900_000_000_000_000_000n,
    ],
  ])
    assert.deepEqual(planCloseSize({ ...setOne, quantity }), {
      whole: false,
      targetBase,
      closeSizeUsd,
    });
}

test(aPartIsSizedAtTheMarkOfTheReadWithHalfALot);

function aQuantityOffTheLotIsCutDownToTheLot() {
  for (const quantity of [
    4_000_050_000_000_000_000n,
    4_000_099_999_999_999_999n,
  ])
    assert.deepEqual(planCloseSize({ ...setOne, quantity }), {
      whole: false,
      targetBase: 4n * UNIT,
      closeSizeUsd: 8_000_100_000_000_000_000_000n,
    });
}

test(aQuantityOffTheLotIsCutDownToTheLot);

function aQuantityBelowOneLotIsRefused() {
  for (const quantity of [50_000_000_000_000n, 99_999_999_999_999n])
    assert.throws(() => planCloseSize({ ...setOne, quantity }), {
      message: "Close quantity is below the smallest size of this market.",
    });
}

test(aQuantityBelowOneLotIsRefused);

function thePartNeverExceedsTheWorthAtTheMark() {
  for (const [set, quantity, closeSizeUsd] of [
    [setOne, 9_999_900_000_000_000_000n, 19_999_900_000_000_000_000_000n],
    [setTwo, 1_234n * UNIT, 24_690_000_000_000_000_000n],
    [setThree, 3_000_000_000_000_000n, 4_320_987_619_320_987_619n],
  ] as const) {
    const plan = planCloseSize({ ...set, quantity });
    assert.equal(plan.whole, false);
    assert.ok(!plan.whole);
    assert.equal(plan.targetBase, quantity);
    assert.equal(plan.closeSizeUsd, closeSizeUsd);
    assert.ok(plan.closeSizeUsd < set.sizeUsdAtMark);
  }
  const setFour = {
    ...setOne,
    sizeBase: 10_000_020_000_000_000_000n,
    sizeUsdAtMark: 20_000_040_000_000_000_000_000n,
  };
  assert.deepEqual(
    planCloseSize({ ...setFour, quantity: 10_000_010_000_000_000_000n }),
    {
      whole: false,
      targetBase: 10n * UNIT,
      closeSizeUsd: setFour.sizeUsdAtMark,
    },
  );
}

test(thePartNeverExceedsTheWorthAtTheMark);

function venueBase(sizeUsd: bigint, mark: bigint, lotSize: bigint) {
  return ((sizeUsd * UNIT) / mark / lotSize) * lotSize;
}

function theArithmeticOfTheVenueGivesTheAskedBase() {
  const cases: readonly (CloseSizeInput & { mark: bigint })[] = [
    { ...setOne, quantity: 9_999_900_000_000_000_000n, mark: 2_000n * UNIT },
    { ...setTwo, quantity: 1_234n * UNIT, mark: 20_000_000_000_000_000n },
    {
      ...setThree,
      quantity: 3_000_000_000_000_000n,
      mark: 1_234_567_891_234_567_891_234n,
    },
  ];
  for (const input of cases) {
    const plan = planCloseSize(input);
    assert.ok(!plan.whole);
    assert.equal(
      venueBase(plan.closeSizeUsd, input.mark, input.lotSize),
      plan.targetBase,
    );
  }
  const buffered = planCloseSize({ ...setOne, quantity: 4n * UNIT });
  assert.ok(!buffered.whole);
  assert.equal(buffered.closeSizeUsd, 8_000_100_000_000_000_000_000n);
  for (const mark of [
    2_000n * UNIT,
    2_000_020_000_000_000_000_000n,
    1_999_980_000_000_000_000_000n,
  ])
    assert.equal(
      venueBase(buffered.closeSizeUsd, mark, setOne.lotSize),
      4n * UNIT,
    );
  assert.equal(
    venueBase(8_000n * UNIT, 2_000n * UNIT, setOne.lotSize),
    4n * UNIT,
  );
  assert.equal(
    venueBase(8_000n * UNIT, 2_000_020_000_000_000_000_000n, setOne.lotSize),
    3_999_900_000_000_000_000n,
  );
}

test(theArithmeticOfTheVenueGivesTheAskedBase);

function aSizeOrALotOfZeroIsRefused() {
  for (const set of [
    { ...setOne, sizeBase: 0n },
    { ...setOne, sizeUsdAtMark: 0n },
    { ...setOne, sizeBase: -1n },
    { ...setOne, sizeUsdAtMark: -1n },
  ])
    assert.throws(() => planCloseSize({ ...set, quantity: 4n * UNIT }), {
      message: "Position is unavailable for this account.",
    });
  for (const lotSize of [0n, -1n])
    assert.throws(
      () => planCloseSize({ ...setOne, lotSize, quantity: 4n * UNIT }),
      { message: "Market order limits are invalid." },
    );
}

test(aSizeOrALotOfZeroIsRefused);

function theFieldsOfAnAnswerCarryTheBaseSize() {
  assert.deepEqual(
    positionDetailFields({
      sizeBase: 500_000_000_000_000_000n,
      liquidationPrice: 0n,
      fundingOwedUsd: 0n,
    }),
    { fundingOwedUsd: "0", sizeBase: "500000000000000000" },
  );
  for (const sizeBase of [0n, -1n, 5, "500000000000000000"])
    assert.deepEqual(positionDetailFields({ sizeBase }), {});
}

test(theFieldsOfAnAnswerCarryTheBaseSize);

async function aRowTakesItsQuantityFromTheBaseSize(context: TestContext) {
  const original = getNativeSnapshot();
  const previousGateway = process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  context.after(() => {
    updateNativeSnapshot(original);
    if (previousGateway === undefined)
      delete process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
    else process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = previousGateway;
  });
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://app.hyperpax.xyz";
  const { nativePositionRows } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const { nativeSymbols, toNativeSymbol } =
    await import("../packages/paxeer-backend/src/nativeMetadata");
  updateNativeSnapshot({ marketCatalog: [], maintenanceMarginUsd: null });
  const first = nativeSymbols()[0];
  assert.ok(first);
  const position = {
    marketId: first.marketId,
    isLong: false,
    positionId: String(first.marketId + 1),
    sizeUsd: (90n * UNIT).toString(),
    entryPrice: (4n * UNIT).toString(),
    collateralUsd: (40n * UNIT).toString(),
    leverage: (2n * UNIT).toString(),
    openedAt: "1",
  };
  updateNativeSnapshot({
    positions: [{ ...position, sizeBase: (20n * UNIT).toString() }],
    markets: [{ symbol: toNativeSymbol(first.symbol), price: 5 }],
  });
  const row = nativePositionRows()[0];
  assert.equal(row.position_qty, -20);
  assert.equal(row.notional, 100);
  assert.equal(row.unrealized_pnl, -20);
  assert.equal(row.imr, 0.5);
  updateNativeSnapshot({ positions: [position] });
  const withoutBase = nativePositionRows()[0];
  assert.equal(withoutBase.position_qty, -22.5);
  assert.equal(withoutBase.notional, 112.5);
  for (const sizeBase of ["0", "-1", "1.5", "20e18", "", 20n * UNIT]) {
    updateNativeSnapshot({ positions: [{ ...position, sizeBase }] });
    assert.equal(nativePositionRows()[0].position_qty, -22.5);
  }
}

test(aRowTakesItsQuantityFromTheBaseSize);

function theOrderRouteSizesNoPartAtTheEntryPrice() {
  const source = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeTrading.ts", import.meta.url),
    "utf8",
  );
  assert.ok(!source.includes("quantity.mul(entry)"));
  assert.ok(!source.includes("size.div(entry)"));
  for (const name of [
    "planCloseSize",
    "getPositionDetails",
    "buildGetMarketConfig",
  ])
    assert.match(source, new RegExp(`\\b${name}\\s*\\(`));
  const client = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeClient.ts", import.meta.url),
    "utf8",
  );
  assert.match(client, /\bsizeBase\b/);
}

test(theOrderRouteSizesNoPartAtTheEntryPrice);
