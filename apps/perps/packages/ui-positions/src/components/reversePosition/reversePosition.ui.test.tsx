// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        "common.buy": "Buy",
        "common.sell": "Sell",
        "common.qty": "Qty",
        "common.price": "Price",
        "common.market": "Market",
        "common.markPrice": "Mark price",
        "positions.reverse.marketCloseLong": "Market Close Long",
        "positions.reverse.marketCloseShort": "Market Close Short",
        "positions.reverse.marketOpenLong": "Market Open Long",
        "positions.reverse.marketOpenShort": "Market Open Short",
        "positions.reverse.reverseToLong": "Reverse to Long",
        "positions.reverse.reverseToShort": "Reverse to Short",
        "positions.reverse.description": "Reverse description",
        "orderEntry.estPnL": "Estimated PnL",
      })[key] ?? key,
  }),
}));

vi.mock("@paxeer-network/types", () => ({
  OrderSide: { BUY: "BUY", SELL: "SELL" },
}));

vi.mock("@paxeer-network/utils", () => ({
  tokenDisplayName: (value: string) => value,
}));

vi.mock("../positions/desktop/symbolBadge", () => ({
  SymbolBadge: () => null,
}));

vi.mock("@paxeer-network/ui", async () => {
  const React = await import("react");
  const passthrough = ({ children, ...props }: any) =>
    React.createElement("div", props, children);
  const Text = passthrough as any;
  Text.formatted = passthrough;
  Text.numeral = passthrough;
  Text.pnl = passthrough;

  return {
    ArrowDownShortIcon: () => null,
    ArrowUpShortIcon: () => null,
    Badge: ({ children }: any) =>
      React.createElement("span", { "data-testid": "badge" }, children),
    Divider: passthrough,
    Flex: passthrough,
    Text,
  };
});

const { ReversePosition } = await import("./reversePosition.ui");

const displayInfo = (isLong: boolean) => ({
  symbol: "PERP_PAX_USDL",
  base: "PAX",
  quote: "USDL",
  baseDp: 2,
  quoteDp: 2,
  positionQty: "5",
  reverseQty: "5",
  markPrice: "1",
  leverage: 5,
  isLong,
  unrealizedPnL: "0",
  pnlNotionalDecimalPrecision: 2,
});

afterEach(() => cleanup());

describe("ReversePosition side labels", () => {
  it.each([
    [true, ["Market Close Long", "Sell"], "Reverse to Short"],
    [false, ["Market Close Short", "Buy"], "Reverse to Long"],
  ])(
    "shows the close and open sides for a %s position",
    (isLong, expectedClose, expectedReverseTo) => {
      render(
        <ReversePosition
          displayInfo={displayInfo(isLong)}
          validationError={null}
          statusMessage={null}
        />,
      );

      expect(screen.getByText(expectedClose[0])).toBeTruthy();
      expect(screen.getAllByText(expectedClose[1])).toHaveLength(2);
      expect(screen.getAllByText(expectedReverseTo)).toHaveLength(2);
    },
  );
});
