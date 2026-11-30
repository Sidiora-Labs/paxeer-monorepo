import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  orderListVariables,
  orderWindowVariables,
  readOrderWindows,
} from "../packages/paxeer-backend/src/core/perps/indexRows";
import { orderListCutAtBound } from "../packages/ui-orders/src/utils/windowBound";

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
    /\bconst\s+wanted\s*=\s*location\s*\.\s*searchParams\s*\.\s*get\s*\(\s*"status"\s*\)\s*;[^\S\r\n]*\r?\n[^\S\r\n]*const\s+result\s*=\s*await\s+readOrderWindows\b/,
  );
}

test(theAdapterGivesTheStateOfTheRequestToTheIndex);

async function anOrderListReadsTheIndexPastTheFirstFiveHundred() {
  const calls: number[] = [];
  const result = await readOrderWindows(async (window) => {
    assert.equal(window, calls.length);
    calls.push(window);
    await Promise.resolve();
    assert.equal(calls.length, window + 1);
    assert.ok(window <= 2);
    return Array.from({ length: window < 2 ? 500 : 120 }, (_, index) => ({
      orderId: String(window * 500 + index),
    }));
  });
  assert.deepEqual(calls, [0, 1, 2]);
  assert.deepEqual(result, {
    rows: Array.from({ length: 1120 }, (_, index) => ({
      orderId: String(index),
    })),
    atBound: false,
  });
  const variables = orderListVariables("abc", "FILLED");
  assert.deepEqual(orderWindowVariables(variables, 2, undefined), {
    userAddress: "abc",
    status: "filled",
    limit: 500,
    offset: 1000,
  });
  assert.deepEqual(orderWindowVariables(variables, 0, undefined), {
    userAddress: "abc",
    status: "filled",
    limit: 500,
    offset: 0,
  });
  assert.deepEqual(variables, {
    userAddress: "abc",
    status: "filled",
    limit: 500,
  });
}

test(anOrderListReadsTheIndexPastTheFirstFiveHundred);

async function anOrderListStopsAtTheFirstShortWindow() {
  for (const length of [499, 0]) {
    const calls: number[] = [];
    const result = await readOrderWindows(async (window) => {
      calls.push(window);
      return Array.from({ length }, (_, index) => ({ orderId: String(index) }));
    });
    assert.deepEqual(calls, [0]);
    assert.deepEqual(result, {
      rows: Array.from({ length }, (_, index) => ({ orderId: String(index) })),
      atBound: false,
    });
  }
  const calls: number[] = [];
  const result = await readOrderWindows(async (window) => {
    calls.push(window);
    assert.ok(window <= 1);
    return Array.from({ length: window === 0 ? 500 : 10 }, (_, index) => ({
      orderId: String(window === 0 ? index : 499 + index),
    }));
  });
  assert.deepEqual(calls, [0, 1]);
  assert.deepEqual(result, {
    rows: Array.from({ length: 509 }, (_, index) => ({
      orderId: String(index),
    })),
    atBound: false,
  });
  assert.equal(new Set(result.rows.map((row) => row.orderId)).size, 509);

  const failedCalls: number[] = [];
  const failure = new Error("Order window unavailable");
  await assert.rejects(
    readOrderWindows(async (window) => {
      failedCalls.push(window);
      if (window === 1) throw failure;
      return Array.from({ length: 500 }, (_, index) => ({
        orderId: String(index),
      }));
    }),
    (error) => error === failure,
  );
  assert.deepEqual(failedCalls, [0, 1]);
}

test(anOrderListStopsAtTheFirstShortWindow);

function anOrderListOfOneMarketAsksTheIndexForThatMarket() {
  const variables = orderListVariables("abc", "FILLED");
  for (const marketId of [7, 0]) {
    assert.deepEqual(orderWindowVariables(variables, 2, marketId), {
      userAddress: "abc",
      status: "filled",
      limit: 500,
      offset: 1000,
      marketId,
    });
  }
  const allMarkets = orderWindowVariables(variables, 0, undefined);
  assert.equal(Object.hasOwn(allMarkets, "marketId"), false);
  const subgraph = readFileSync(
    join(
      root,
      "apps/perps/packages/paxeer-backend/src/hooks/perps/useSubgraph.ts",
    ),
    "utf8",
  );
  const queryStart = subgraph.indexOf("export const ORDERS_QUERY");
  assert.ok(queryStart >= 0);
  const queryEnd = subgraph.indexOf("export const", queryStart + 1);
  assert.ok(queryEnd > queryStart);
  const ordersQuery = subgraph.slice(queryStart, queryEnd);
  for (const name of ["marketId", "offset"])
    assert.ok(
      (ordersQuery.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length >= 2,
    );
  const adapter = readFileSync(
    join(root, "apps/perps/packages/paxeer-backend/src/nativeClient.ts"),
    "utf8",
  );
  for (const name of ["orderWindowVariables", "readOrderWindows"])
    assert.match(adapter, new RegExp(`\\b${name}\\s*\\(`));
}

test(anOrderListOfOneMarketAsksTheIndexForThatMarket);

async function anOrderListEndsAtItsWindowBound() {
  for (const lastLength of [500, 499]) {
    const calls: number[] = [];
    const result = await readOrderWindows(async (window) => {
      calls.push(window);
      assert.ok(window < 10);
      return Array.from(
        { length: window === 9 ? lastLength : 500 },
        (_, index) => ({
          orderId: String(window * 500 + index),
        }),
      );
    });
    assert.deepEqual(
      calls,
      Array.from({ length: 10 }, (_, index) => index),
    );
    assert.deepEqual(result, {
      rows: Array.from({ length: 4500 + lastLength }, (_, index) => ({
        orderId: String(index),
      })),
      atBound: lastLength === 500,
    });
  }
  const adapter = readFileSync(
    join(root, "apps/perps/packages/paxeer-backend/src/nativeClient.ts"),
    "utf8",
  );
  assert.match(adapter, /\bcut_at_window_bound\b/);
}

test(anOrderListEndsAtItsWindowBound);

function theListSaysWhenItWasCutAtItsWindowBound() {
  const meta = {
    current_page: 1,
    records_per_page: 50,
    total: 5000,
    cut_at_window_bound: true,
  };
  assert.equal(orderListCutAtBound(meta), true);
  assert.deepEqual(meta, {
    current_page: 1,
    records_per_page: 50,
    total: 5000,
    cut_at_window_bound: true,
  });
}

test(theListSaysWhenItWasCutAtItsWindowBound);

function theListSaysNothingBelowItsWindowBound() {
  for (const meta of [
    { current_page: 1, records_per_page: 50, total: 4999 },
    { cut_at_window_bound: false },
    { cut_at_window_bound: "true" },
    { cut_at_window_bound: 1 },
    { cut_at_window_bound: null },
    {},
    null,
    undefined,
    true,
    "cut_at_window_bound",
    1,
  ]) {
    assert.equal(orderListCutAtBound(meta), false, JSON.stringify(meta));
  }
}

test(theListSaysNothingBelowItsWindowBound);

function theScriptGivesTheMarkOfTheCutToBothViews() {
  const directory = join(
    root,
    "apps/perps/packages/ui-orders/src/components/orderList",
  );
  const script = readFileSync(join(directory, "orderList.script.tsx"), "utf8");
  assert.match(
    script,
    /import\s*\{\s*orderListCutAtBound\s*\}\s*from\s*"\.\.\/\.\.\/utils\/windowBound"/,
  );
  assert.match(
    script,
    /const\s+cutAtWindowBound\s*=\s*orderListCutAtBound\(meta\)/,
  );
  assert.match(script, /return\s*\{[^}]*\bcutAtWindowBound\s*,/);
  assert.match(script, /return\s+parsePagination\(meta\)/);

  const ui = readFileSync(join(directory, "orderList.ui.tsx"), "utf8");
  const desktopStart = ui.indexOf("export const DesktopOrderList");
  const mobileStart = ui.indexOf("export const MobileOrderList");
  const mobileEnd = ui.indexOf("const CancelAll");
  assert.ok(desktopStart >= 0 && mobileStart > desktopStart);
  assert.ok(mobileEnd > mobileStart);
  for (const [view, rows] of [
    [ui.slice(desktopStart, mobileStart), "AuthGuardDataTable"],
    [ui.slice(mobileStart, mobileEnd), "ListView"],
  ]) {
    assert.match(
      view,
      new RegExp(
        `<${rows}\\b[\\s\\S]*?/>\\s*\\{props\\.cutAtWindowBound\\s*&&\\s*\\(\\s*<p\\s+className="[^"]*oui-text-2xs oui-text-base-contrast-54"\\s*>\\s*\\{t\\("orders\\.olderNotListed"\\)\\}\\s*</p>\\s*\\)\\}`,
      ),
    );
    assert.equal(
      (view.match(/t\("orders\.olderNotListed"\)/g) ?? []).length,
      1,
    );
  }
  const widget = readFileSync(join(directory, "orderList.widget.tsx"), "utf8");
  for (const view of ["DesktopOrderList", "MobileOrderList"]) {
    assert.match(widget, new RegExp(`<${view}\\s+\\{\\.\\.\\.state\\}`));
  }
}

test(theScriptGivesTheMarkOfTheCutToBothViews);
