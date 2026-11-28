import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { orderListVariables } from "../packages/paxeer-backend/src/core/perps/indexRows";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function theListOfFilledOrdersAsksTheIndexForTheStateFilled() {
  assert.deepEqual(orderListVariables("abc", "FILLED"), {
    userAddress: "abc",
    status: "filled",
    limit: 500,
  });
}

test(theListOfFilledOrdersAsksTheIndexForTheStateFilled);

function theListOfCancelledOrdersAsksTheIndexForTheStateCancelled() {
  assert.deepEqual(orderListVariables("abc", "CANCELLED"), {
    userAddress: "abc",
    status: "cancelled",
    limit: 500,
  });
}

test(theListOfCancelledOrdersAsksTheIndexForTheStateCancelled);

function theListOfRestingOrdersStillAsksForTheStateActive() {
  assert.deepEqual(orderListVariables("abc", "INCOMPLETE"), {
    userAddress: "abc",
    status: "active",
    limit: 500,
  });
}

test(theListOfRestingOrdersStillAsksForTheStateActive);

function aListOfAnotherStateAsksTheIndexForNoState() {
  for (const status of [
    "ALL",
    "NEW",
    "PARTIAL_FILLED",
    "REJECTED",
    "COMPLETED",
    "REPLACED",
    "filled",
    "",
    null,
  ]) {
    const variables = orderListVariables("abc", status);
    assert.deepEqual(
      variables,
      { userAddress: "abc", limit: 500 },
      String(status),
    );
    assert.equal(Object.hasOwn(variables, "status"), false, String(status));
  }
}

test(aListOfAnotherStateAsksTheIndexForNoState);

function eachStateAskedIsAStateOfTheTableOfTheIndex() {
  const migration = readFileSync(
    join(root, "services/platform/perps-data/migrations/0002_projections.sql"),
    "utf8",
  );
  const lines = migration.split(/\r?\n/);
  const tableStart = lines.findIndex((line) =>
    /^CREATE TABLE perps\.orders\s*\(/.test(line),
  );
  assert.ok(tableStart >= 0);
  const tableEnd = lines.findIndex(
    (line, index) => index > tableStart && /^\);/.test(line),
  );
  assert.ok(tableEnd > tableStart);
  const statusLine = lines
    .slice(tableStart + 1, tableEnd)
    .find((line) => /\bstatus\s+text\b/.test(line));
  assert.ok(statusLine);
  for (const [status, expected] of [
    ["INCOMPLETE", "active"],
    ["FILLED", "filled"],
    ["CANCELLED", "cancelled"],
  ] as const) {
    const variables = orderListVariables("abc", status);
    assert.deepEqual(variables, {
      userAddress: "abc",
      status: expected,
      limit: 500,
    });
    assert.ok(statusLine.includes(`'${variables.status}'`), status);
  }
}

test(eachStateAskedIsAStateOfTheTableOfTheIndex);

function theAdapterGivesTheStateOfTheRequestToTheIndex() {
  const adapter = readFileSync(
    join(root, "apps/perps/packages/paxeer-backend/src/nativeClient.ts"),
    "utf8",
  );
  assert.match(
    adapter,
    /\borderListVariables\s*\(\s*state\s*\.\s*address\s*!\s*\.\s*toLowerCase\s*\(\s*\)\s*,\s*wanted\s*,?\s*\)/,
  );
  assert.match(
    adapter,
    /\bconst\s+wanted\s*=\s*location\s*\.\s*searchParams\s*\.\s*get\s*\(\s*"status"\s*\)\s*;[^\S\r\n]*\r?\n[^\S\r\n]*const\s+result\s*=\s*await\s+subgraphQuery\b/,
  );
}

test(theAdapterGivesTheStateOfTheRequestToTheIndex);
