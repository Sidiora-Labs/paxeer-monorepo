import assert from "node:assert/strict";
import test from "node:test";
import { getTodayPerformance } from "./todayPerformance";

const today = "2024-02-07";

test("a row of today without a balance gives PnL and volume, no ROI", () => {
  assert.deepEqual(
    getTodayPerformance(
      [
        { date: "2024-02-06", pnl: 3, perp_volume: 10 },
        { date: today, pnl: -4.0023, perp_volume: 2229.93 },
      ],
      today,
    ),
    { pnl: -4.0023, roi: null, vol: 2229.93 },
  );
});

test("a day without a trade is zero, not missing", () => {
  assert.deepEqual(
    getTodayPerformance([{ date: today, pnl: 0, perp_volume: 0 }], today),
    { pnl: 0, roi: null, vol: 0 },
  );
});

test("a row estimated from the balance keeps its ROI", () => {
  assert.deepEqual(
    getTodayPerformance(
      [
        {
          date: today,
          pnl: 5,
          perp_volume: 20,
          account_value: 105,
          base_account_value: 100,
          __isCalculated: true,
        },
      ],
      today,
    ),
    { pnl: 5, roi: 0.05, vol: 20 },
  );
});

test("no rows, or rows that end before today, give nothing", () => {
  assert.equal(getTodayPerformance([], today), null);
  assert.equal(
    getTodayPerformance([{ date: "2024-02-06", pnl: 3 }], today),
    null,
  );
});
