import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..");

test("compact market last-price column is sourced from the live mark", () => {
  const source = readFileSync(
    join(root, "packages/markets/src/components/shared/column.tsx"),
    "utf8",
  );
  const column = source.slice(
    source.indexOf("export function getLastColumn()"),
    source.indexOf("export function getMarkColumn()"),
  );

  assert.match(column, /title: i18n\.t\("markets\.column\.mark"\)/);
  assert.match(column, /dataIndex: "mark_price"/);
  assert.doesNotMatch(column, /dataIndex: "last_price"/);
});

test("mobile sheets label mark prices as mark prices", () => {
  for (const file of [
    "packages/ui-orders/src/components/orderList/mobile/editSheet/editSheet.ui.tsx",
    "packages/ui-positions/src/components/positions/closePosition/closePositions.mobile.ui.tsx",
  ]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.match(source, /t\("common\.markPrice"\)/, file);
    assert.doesNotMatch(source, /t\("common\.lastPrice"\)/, file);
  }
});
