import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import Decimal, { zero } from "../../../../../utils/src/decimal";

// Exercise the real hook with a fixed account and no network providers.
function render(rows: unknown[], movements: unknown[] = []) {
  const hooks = {
    useIndexPricesStream: () => ({}),
    useLocalStorage: () => ["7D"],
    useCollateral: () => ({ totalValue: 25 }),
    usePrivateQuery: () => ({ data: movements }),
    useStatisticsDaily: () => [rows],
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
    return String(state.aggregateValue.pnl);
  }
  return renderToStaticMarkup(React.createElement(Panel));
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
  assert.equal(render([valid, { date: "2024-02-02", pnl: 3 }]), "7"));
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
