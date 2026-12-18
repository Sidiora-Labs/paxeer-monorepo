import assert from "node:assert/strict";
import test from "node:test";
import { formatNum } from "../packages/utils/src/formatNum";

test("known zero amounts stay distinct from unavailable account figures", () => {
  for (const format of [formatNum.assetValue, formatNum.collateral, formatNum.pnl, formatNum.roi, formatNum.notional]) {
    assert.equal(format(0)?.toString(), "0");
    assert.equal(format("0")?.toString(), "0");
    assert.equal(format(undefined), undefined);
    assert.equal(format(" "), undefined);
    assert.equal(format(NaN), undefined);
  }
});
