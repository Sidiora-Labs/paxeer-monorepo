import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import Decimal, { zero } from "../../../../../utils/src/decimal";

// Exercise the real hook with a fixed account and no network providers.
function render(
  rows: unknown[],
  movements: unknown[] = [],
  statisticsState: Record<string, unknown> = {},
  details = false,
) {
  const hooks = {
    useIndexPricesStream: () => ({}),
    useLocalStorage: () => ["7D"],
    useCollateral: () => ({ totalValue: 25 }),
    usePrivateQuery: () => ({ data: movements }),
    useStatisticsDaily: () => [rows, statisticsState],
    useUserStatistics: () => [{}],
    useBalanceTopic: () => {},
    useAssetsHistory: () => [movements],
  };
  const source = readFileSync(
    new URL("./useAssetHistory.ts", import.meta.url),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const imports = new Map<string, unknown>([
    ["react", React],
    ["date-fns", require("date-fns")],
    ["@paxeer-network/utils", { Decimal, zero }],
    ["@paxeer-network/hooks", hooks],
    ["@paxeer-network/i18n", { useTranslation: () => ({ t: String }) }],
  ]);
  const api: any = {};
  new Function("require", "exports", outputText)(
    (id: string) => imports.get(id),
    api,
  );
  function Panel() {
    const state = api.useAssetsHistoryData("period", { isRealtime: true });
    return details
      ? JSON.stringify({
          aggregateValue: state.aggregateValue,
          dataLength: state.data.length,
          balanceDataLength: state.balanceData.length,
          volumeUpdateDate: state.volumeUpdateDate,
          historyFailed: state.historyFailed,
          historyLoading: state.historyLoading,
        })
      : String(state.aggregateValue.pnl);
  }
  return renderToStaticMarkup(React.createElement(Panel)).replaceAll(
    "&quot;",
    '"',
  );
}

const valid = {
  date: "2024-02-01",
  snapshot_time: 1,
  account_value: 20,
  pnl: 2,
};
test("empty history", () => assert.equal(render([]), "0"));
test("one snapshot", () => assert.equal(render([valid]), "7"));
test("missing last balance", () =>
  assert.equal(render([valid, { date: "2024-02-02", pnl: 3 }]), "10"));
test("null figures and incomplete movements", () =>
  assert.equal(
    render(
      [valid, { account_value: null, pnl: null }],
      [
        {
          status: "COMPLETED",
          trans_status: "COMPLETED",
          created_time: 2,
          side: "DEPOSIT",
          token: "USDC",
          amount: null,
        },
      ],
    ),
    "7",
  ));
test("failed read is distinct from never traded", () => {
  const failed = JSON.parse(render([], [], { error: new Error("down") }, true));
  const neverTraded = JSON.parse(
    render(
      [
        { date: "2024-02-01", pnl: 0, perp_volume: 0 },
        { date: "2024-02-02", pnl: 0, perp_volume: 0 },
      ],
      [],
      {},
      true,
    ),
  );
  assert.equal(failed.historyFailed, true);
  assert.equal(failed.dataLength, 0);
  assert.equal(neverTraded.historyFailed, false);
  assert.equal(neverTraded.dataLength, 0);
  assert.equal(neverTraded.aggregateValue.pnl, 0);
});

test("loading history does not render zero figures", () => {
  const loading = JSON.parse(render([], [], { isLoading: true }, true));
  assert.equal(loading.historyLoading, true);
  assert.equal(loading.dataLength, 0);
});

test("balance-free rows sum PnL and volume while ROI stays null", () => {
  const state = JSON.parse(
    render(
      Array.from({ length: 7 }, (_, index) => ({
        date: `2024-02-${String(index + 1).padStart(2, "0")}`,
        pnl: index === 6 ? -3.94177260878815 : 0,
        perp_volume: index === 6 ? 2265.83732 : 0,
      })),
      [],
      {},
      true,
    ),
  );
  assert.equal(state.aggregateValue.pnl, -3.94177260878815);
  assert.equal(state.aggregateValue.vol, 2265.83732);
  assert.equal(state.aggregateValue.roi, null);
  assert.equal(state.dataLength, 7);
  assert.equal(state.balanceDataLength, 0);
});

test("calculate anchors the added row on the latest balance", () => {
  const state = JSON.parse(
    render(
      [
        { date: "2024-02-01", account_value: 20, snapshot_time: 1, pnl: 2 },
        { date: "2024-02-02", pnl: 3, perp_volume: 4 },
        { date: "2024-02-03", pnl: 5, perp_volume: 6 },
      ],
      [],
      {},
      true,
    ),
  );
  assert.equal(state.dataLength, 4);
  assert.equal(state.balanceDataLength, 2);
});

test("mergeData adds no row when no balance exists", () => {
  const state = JSON.parse(
    render(
      [
        { date: "2024-02-02", pnl: 3, perp_volume: 4 },
        { date: "2024-02-03", pnl: 5, perp_volume: 6 },
      ],
      [],
      {},
      true,
    ),
  );
  assert.equal(state.dataLength, 2);
  assert.equal(state.balanceDataLength, 0);
});
