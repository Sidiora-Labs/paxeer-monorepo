import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAccountFeeTier } from "../packages/hooks/src/native/useAccountFeeTier";
import { updateNativeSnapshot } from "../packages/paxeer-backend/src/runtime";
import { feeTierView } from "../packages/paxeer-backend/src/core/perps/feeTier";
import { dataSource } from "../packages/portfolio/src/pages/feeTier/dataSource";

test("fee summary uses the connected account including tier zero and maker rebates", () => {
  function Summary() {
    const view = useAccountFeeTier();
    return view
      ? [view.tier, view.volume, view.maker, view.taker].join("/")
      : "--";
  }
  const read = () => renderToStaticMarkup(React.createElement(Summary));
  updateNativeSnapshot({
    connected: true,
    feeTier: feeTierView([0, 450n, 150n, 0n]),
  });
  assert.equal(read(), "0/0/1.5/4.5");
  updateNativeSnapshot({
    feeTier: feeTierView([1, 400n, -10n, 5000000n * 10n ** 18n]),
  });
  assert.equal(read(), "1/5000000/-0.1/4");
  updateNativeSnapshot({ connected: false });
  assert.equal(read(), "--");
  updateNativeSnapshot({ connected: true, feeTier: undefined });
  assert.equal(read(), "--");
});

test("reference fees use the native default thresholds and ppm rates", () => {
  assert.deepEqual(
    dataSource.map((row) => row.tier),
    [0, 1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    dataSource.map((row) => row.volume_min! / 1e6),
    [0, 5, 25, 100, 500, 2000, 7000],
  );
  const ppm = (rate: string) => Math.round(parseFloat(rate) * 10000);
  assert.deepEqual(
    dataSource.map((row) => ppm(row.maker_fee)),
    [150, 120, 80, 40, 0, 0, 0],
  );
  assert.deepEqual(
    dataSource.map((row) => ppm(row.taker_fee)),
    [450, 400, 350, 300, 280, 260, 240],
  );
});
