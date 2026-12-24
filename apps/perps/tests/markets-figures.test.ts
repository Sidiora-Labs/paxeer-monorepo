import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUnits } from "viem";
import { fundingRate8h } from "../packages/hooks/src/paxeer-network/fundingRateDisplay";

test("markets funding uses the trade-page source and converts to eight hours", () => {
  const now = 1_700_000_000_000;
  assert.equal(
    fundingRate8h(
      { est_funding_rate: 0.0012, next_funding_time: now + 60_000 },
      1,
      now,
    ),
    0.0096,
  );
  assert.equal(
    fundingRate8h(
      { last_funding_rate_hourly: parseUnits("0.0001", 18) },
      8,
      now,
    ),
    0.0008,
  );
});

test("markets funding keeps zero and leaves an unknown rate unavailable", () => {
  assert.equal(fundingRate8h({ est_funding_rate: 0 }, 1, 1), 0);
  assert.equal(fundingRate8h({}, 1, 1), null);
});
