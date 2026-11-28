import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { collateralHoldingRows } from "../packages/paxeer-backend/src/core/perps/holdingRows";
import {
  isStableHolding,
  sameAssetName,
} from "../packages/portfolio/src/pages/assets/assetsPage/assetRows";
import { tokenDisplayName } from "../packages/utils/src/symbol";
import {
  getNativeSnapshot,
  updateNativeSnapshot,
} from "../packages/paxeer-backend/src/runtime";

const root = fileURLToPath(new URL("../", import.meta.url));

function noRowBeforeTheCollateralIsRead() {
  for (const value of [null, undefined, NaN, Infinity, -Infinity]) {
    assert.deepEqual(collateralHoldingRows(value), []);
  }
}

function oneRowUnderTheKeyOfTheStableCollateral() {
  for (const holding of [1250.5, 0]) {
    assert.deepEqual(collateralHoldingRows(holding), [
      {
        token: "USDC",
        holding,
        frozen: 0,
        pending_short: 0,
        isolated_margin: 0,
        isolated_order_frozen: 0,
        updated_time: 0,
      },
    ]);
  }
}

function theRowsStayTheSameArrayWhileTheFigureStands() {
  const first = collateralHoldingRows(5);
  assert.equal(collateralHoldingRows(5, first), first);
  const changed = collateralHoldingRows(6, first);
  assert.notEqual(changed, first);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].holding, 6);
  assert.equal(first[0].holding, 5);
  assert.deepEqual(collateralHoldingRows(null, first), []);
  const empty = collateralHoldingRows(null);
  assert.equal(collateralHoldingRows(null, empty), empty);
}

async function theAdapterTakesTheRowsFromTheSnapshot(context?: TestContext) {
  if (isMainThread) {
    assert.ok(context);
    const worker = new Worker(new URL(import.meta.url), {
      execArgv: ["--import", "tsx"],
    });
    context.after(async () => {
      await worker.terminate();
    });
    await new Promise<void>((resolve, reject) => {
      worker.once("error", reject);
      worker.once("exit", (code) =>
        reject(
          new Error(`Holding assertions exited before completion: ${code}`),
        ),
      );
      worker.once("message", (message) => {
        try {
          assert.equal(message, "assertions-passed");
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
    return;
  }

  const original = getNativeSnapshot();
  try {
    process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??=
      "https://api1.mainnet-beta.paxeer.network";
    const { nativeHoldingRows } =
      await import("../packages/paxeer-backend/src/nativeClient");
    updateNativeSnapshot({ totalVaultUsd: null });
    assert.deepEqual(nativeHoldingRows(), []);
    updateNativeSnapshot({ totalVaultUsd: 77.25 });
    const first = nativeHoldingRows();
    assert.equal(first.length, 1);
    assert.equal(first[0].token, "USDC");
    assert.equal(first[0].holding, 77.25);
    assert.equal(nativeHoldingRows(), first);
    updateNativeSnapshot({ totalVaultUsd: 80 });
    const changed = nativeHoldingRows();
    assert.equal(changed.length, 1);
    assert.equal(changed[0].holding, 80);
    assert.notEqual(changed, first);
    assert.equal(first[0].holding, 77.25);
  } finally {
    updateNativeSnapshot(original);
  }
}

function onlyTheStableKeyCountsInFull() {
  assert.equal(isStableHolding("USDC"), true);
  for (const key of ["USDL", "usdc", "ETH", ""]) {
    assert.equal(isStableHolding(key), false);
  }
}

function theAssetFilterComparesTheShownNames() {
  assert.equal(sameAssetName("USDC", "USDL", tokenDisplayName), true);
  assert.equal(sameAssetName("USDC", "USDC", tokenDisplayName), true);
  assert.equal(sameAssetName("ETH", "ETH", tokenDisplayName), true);
  assert.equal(sameAssetName("ETH", "USDL", tokenDisplayName), false);
  assert.equal(sameAssetName("USDC", "ETH", tokenDisplayName), false);
}

function theRuntimeThePageAndTheFilterUseTheFunctions() {
  const runtime = readFileSync(
    join(root, "packages/hooks/src/native/NativeRuntime.tsx"),
    "utf8",
  );
  const batch = runtime.match(/app\.batchUpdateForPortfolio([\s\S]*?)as any/);
  assert.ok(batch);
  assert.match(batch[1], /\bholding\s*:/);
  assert.match(batch[1], /\bnativeHoldingRows\s*\(/);

  const page = readFileSync(
    join(
      root,
      "packages/portfolio/src/pages/assets/assetsPage/assets.script.ts",
    ),
    "utf8",
  );
  assert.match(page, /\bisStableHolding\s*\(/);
  const filter = readFileSync(
    join(root, "packages/portfolio/src/hooks/useAssetsAccountFilter.ts"),
    "utf8",
  );
  assert.match(filter, /\bsameAssetName\s*\(/);
  assert.equal(filter.includes("child.token === selectedAsset"), false);
}

if (isMainThread) {
  test(noRowBeforeTheCollateralIsRead);
  test(oneRowUnderTheKeyOfTheStableCollateral);
  test(theRowsStayTheSameArrayWhileTheFigureStands);
  test(theAdapterTakesTheRowsFromTheSnapshot);
  test(onlyTheStableKeyCountsInFull);
  test(theAssetFilterComparesTheShownNames);
  test(theRuntimeThePageAndTheFilterUseTheFunctions);
} else {
  void theAdapterTakesTheRowsFromTheSnapshot().then(() => {
    assert.ok(parentPort);
    parentPort.postMessage("assertions-passed");
  });
}
