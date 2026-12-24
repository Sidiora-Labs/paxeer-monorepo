import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import Decimal from "../../../../../utils/src/decimal";

const passthrough = (props: any) =>
  React.createElement("div", null, props.children);

test("performance section renders balance-free figures and charts", () => {
  const source = readFileSync(
    new URL("./performance.ui.tsx", import.meta.url),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const api: any = {};
  const ui = {
    Card: passthrough,
    EmptyDataState: () => React.createElement("div", null, "No results found."),
    Grid: passthrough,
    Box: passthrough,
    Statistic: (props: any) => React.createElement("div", null, props.children),
    Text: passthrough,
    Flex: passthrough,
    Tooltip: passthrough,
    cn: (...values: unknown[]) => values.filter(Boolean).join(" "),
  };
  const chart = {
    PnlAreaChart: passthrough,
    PnLBarChart: passthrough,
    VolBarChart: passthrough,
    VolumeAreaChart: passthrough,
  };
  new Function("require", "exports", outputText)(
    (id: string) =>
      new Map<string, unknown>([
        ["react", { ...React, default: React }],
        ["@paxeer-network/chart", chart],
        [
          "@paxeer-network/i18n",
          { useTranslation: () => ({ t: (key: string) => key }) },
        ],
        ["@paxeer-network/ui", ui],
        ["@paxeer-network/utils", { Decimal }],
        ["../shared/periodHeader", { PeriodTitle: passthrough }],
      ]).get(id),
    api,
  );
  const rows = Array.from({ length: 7 }, (_, index) => ({
    date: `2024-02-${index + 1}`,
    pnl: index === 6 ? -3.94177260878815 : 0,
    perp_volume: index === 6 ? 2265.83732 : 0,
  }));
  const markup = renderToStaticMarkup(
    React.createElement(api.PerformanceUI, {
      periodTypes: ["7D"],
      period: "7D",
      onPeriodChange: () => {},
      aggregateValue: { pnl: -3.94177260878815, vol: 2265.83732, roi: null },
      data: rows,
      invisible: false,
      historyFailed: false,
      visible: true,
      volumeUpdateDate: "2024-02-07",
      curPeriod: "7D",
    }),
  );
  assert.match(markup, /-3\.94177260878815/);
  assert.match(markup, /2265\.83732/);
  assert.doesNotMatch(markup, /No results found\./);
});

test("failed and never-traded states keep distinct figures", () => {
  const source = readFileSync(
    new URL("./performance.ui.tsx", import.meta.url),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const api: any = {};
  const passthroughUI = {
    Card: passthrough,
    EmptyDataState: () => React.createElement("div", null, "No results found."),
    Grid: passthrough,
    Box: passthrough,
    Statistic: (props: any) => React.createElement("div", null, props.children),
    Text: passthrough,
    Flex: passthrough,
    Tooltip: passthrough,
    cn: (...values: unknown[]) => values.filter(Boolean).join(" "),
  };
  new Function("require", "exports", outputText)(
    (id: string) =>
      new Map<string, unknown>([
        ["react", { ...React, default: React }],
        [
          "@paxeer-network/chart",
          {
            PnlAreaChart: passthrough,
            PnLBarChart: passthrough,
            VolBarChart: passthrough,
            VolumeAreaChart: passthrough,
          },
        ],
        [
          "@paxeer-network/i18n",
          { useTranslation: () => ({ t: (key: string) => key }) },
        ],
        ["@paxeer-network/ui", passthroughUI],
        ["@paxeer-network/utils", { Decimal }],
        ["../shared/periodHeader", { PeriodTitle: passthrough }],
      ]).get(id),
    api,
  );
  const props = {
    periodTypes: ["7D"],
    period: "7D",
    onPeriodChange: () => {},
    aggregateValue: { pnl: 0, vol: 0, roi: null },
    data: [],
    invisible: false,
    visible: true,
    volumeUpdateDate: "",
    curPeriod: "7D",
    historyFailed: true,
    historyLoading: false,
  };
  const failed = renderToStaticMarkup(
    React.createElement(api.PerformanceUI, props),
  );
  assert.match(failed, /--/);
  assert.doesNotMatch(failed, /0\.00/);
  const never = renderToStaticMarkup(
    React.createElement(api.PerformanceUI, { ...props, historyFailed: false }),
  );
  assert.match(never, /0/);
});
