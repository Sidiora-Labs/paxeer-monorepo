import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { positionBaseQuantity } from "../packages/paxeer-backend/src/core/perps/positionDetails";

function theQuantityOfAPositionIsItsBaseSize() {
  assert.equal(
    positionBaseQuantity("1500000000000000000", 4000, 2000, true),
    1.5,
  );
  assert.equal(
    positionBaseQuantity("1500000000000000000", 4000, 2000, false),
    -1.5,
  );
}

test(theQuantityOfAPositionIsItsBaseSize);

function theQuantityFallsBackToTheQuotientWithoutABaseSize() {
  for (const sizeBase of [
    undefined,
    "",
    "0",
    "000",
    "no base size",
    "1.5",
    "-1",
  ]) {
    assert.equal(positionBaseQuantity(sizeBase, 4000, 2000, true), 2);
    assert.equal(positionBaseQuantity(sizeBase, 4000, 2000, false), -2);
    assert.equal(positionBaseQuantity(sizeBase, 4000, 0, true), 0);
    assert.equal(positionBaseQuantity(sizeBase, 4000, 0, false), 0);
  }
}

test(theQuantityFallsBackToTheQuotientWithoutABaseSize);

function theOrderEntrySumsTheQuantityOfTheFunction() {
  const source = readFileSync(
    new URL(
      "../packages/hooks/src/next/useOrderEntry/useOrderEntry.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    source,
    /import\s*\{\s*positionBaseQuantity\s*\}\s*from\s*"@paxeer-network\/paxeer-backend\/core\/perps\/positionDetails"/,
  );
  const start = source.indexOf("const currentPosition = native.positions");
  const end = source.indexOf("const reset =", start);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const sum = source.slice(start, end);
  assert.match(
    sum,
    /\.filter\(\(row\) => Number\(row\.marketId\) === Number\(info\?\.marketId\)\)/,
  );
  assert.match(
    sum,
    /\.reduce\(\s*\(total, row\) =>\s*total\s*\+\s*positionBaseQuantity\(\s*row\.sizeBase,\s*Number\(row\.sizeUsd\),\s*Number\(row\.entryPrice\),\s*row\.isLong,?\s*\),\s*0,?\s*\)/,
  );
  assert.doesNotMatch(sum, /\//);
}

test(theOrderEntrySumsTheQuantityOfTheFunction);

function theRowsOfThePositionsUseTheSameFunction() {
  const source = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeClient.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /import\s*\{[^}]*\bpositionBaseQuantity\b[^}]*\}\s*from\s*"\.\/core\/perps\/positionDetails"/,
  );
  const start = source.indexOf("export function nativePositionRows()");
  const end = source.indexOf("\nexport ", start + 1);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const rows = source.slice(start, end);
  assert.match(
    rows,
    /const quantity = positionBaseQuantity\(\s*position\.sizeBase,\s*size,\s*entry,\s*position\.isLong,?\s*\)/,
  );
  assert.match(rows, /position_qty:\s*quantity\b/);
  assert.doesNotMatch(rows, /\bsize\s*\/\s*entry\b/);
}

test(theRowsOfThePositionsUseTheSameFunction);
