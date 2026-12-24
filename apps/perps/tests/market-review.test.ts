import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { orderEntry } from "../packages/i18n/src/locale/module/orderEntry";
import { getLimitPriceWarning } from "../packages/hooks/src/limitPriceWarningRules";

test("market review discloses the wallet exception to slippage protection", () => {
  const load = createRequire(import.meta.url);
  Object.assign(globalThis, { React });
  const stub = (name: string, exports: object) => {
    const id = load.resolve(name);
    load.cache[id] = { id, loaded: true, exports } as NodeModule;
  };
  const box = ({ children }: any) => React.createElement("div", null, children);
  stub("@paxeer-network/hooks", {
    usePositionStream: () => [{ rows: [] }],
    useLocalStorage: () => [true],
    useBadgeBySymbol: () => ({}),
    useMarkPriceBySymbol: () => undefined,
    getLimitPriceWarning,
    formatWarningPrice: (value: number) => String(value),
  });
  stub("@paxeer-network/i18n", {
    useTranslation: () => ({
      t: (key: keyof typeof orderEntry) => orderEntry[key] ?? key,
    }),
  });
  stub("@paxeer-network/ui", {
    Text: Object.assign(box, { formatted: box, numeral: box }),
    Grid: box,
    Flex: box,
    Badge: box,
    Checkbox: box,
    Button: box,
    Divider: box,
    cn: () => "",
    textVariants: () => "",
    registerSimpleDialog: () => {},
  });
  const { OrderConfirmDialog } = load(
    "../packages/ui-order-entry/src/components/dialog/confirm.ui",
  );
  function review(order_type: string, reduce_only = false, source = "wallet") {
    return renderToStaticMarkup(
      React.createElement(OrderConfirmDialog, {
        order: {
          symbol: "PERP_ETH_USDC",
          side: "BUY",
          order_quantity: "1",
          total: "3000",
          order_type,
          reduce_only,
          native_funding: { source, requiredAmount: 1000000n },
        },
        symbolInfo: { quote: "USDC", quote_dp: 6, base_dp: 8 },
      }),
    );
  }
  const warning = /wallet.*no slippage limit/i;
  assert.match(review("MARKET"), warning);
  assert.doesNotMatch(review("MARKET", true), warning);
  assert.doesNotMatch(review("LIMIT"), warning);
  assert.doesNotMatch(review("MARKET", false, "margin"), warning);
});
