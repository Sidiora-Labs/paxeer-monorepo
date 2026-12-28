// @vitest-environment jsdom
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopMarkPrice } from "./markPrice.desktop";
import { DesktopMarkPrice as LegacyMarkPrice } from "../../../../../trading/src/components/desktop/orderBook/markPrice.desktop";

import { DesktopOrderBook } from "./index.desktop";
import { DesktopOrderBook as LegacyDesktop } from "../../../../../trading/src/components/desktop/orderBook/index.desktop";
import { OrderBook as MobileOrderBook } from "../../mobile/orderBook";
import { OrderBook as LegacyMobile } from "../../../../../trading/src/components/mobile/orderBook";

let mobile = false;
vi.mock("@paxeer-network/hooks", () => ({
  useLocalStorage: (_: string, value: unknown) => [value, vi.fn()],
}));
vi.mock("@paxeer-network/ui/marketPause", () => ({
  MarketPrice: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@paxeer-network/i18n", async () => {
  const { trading } =
    await import("../../../../../i18n/src/locale/module/trading");
  return {
    useTranslation: () => ({ t: (key: keyof typeof trading) => trading[key] }),
  };
});
vi.mock("@paxeer-network/ui", () => ({
  cn: (...classes: string[]) => classes.filter(Boolean).join(" "),
  Text: Object.assign(
    ({ children }: React.PropsWithChildren) => <span>{children}</span>,
    { numeral: () => null },
  ),
  Tooltip: ({
    content,
    children,
  }: React.PropsWithChildren<{ content: string }>) => (
    <div title={content}>{children}</div>
  ),
  Box: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Flex: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Grid: React.forwardRef<HTMLDivElement, React.PropsWithChildren>(
    ({ children }, ref) => <div ref={ref}>{children}</div>,
  ),
  SimpleDialog: () => null,
  Spinner: () => <div role="progressbar" />,
  useScreen: () => ({ isMobile: mobile }),
}));

vi.mock("../../base/orderBook", () => ({ BuySellRatioBar: () => null }));
vi.mock("../../mobile/fundingRate", () => ({ FundingRateWidget: () => null }));
vi.mock("../../mobile/orderBook/depthSelect", () => ({
  DepthSelect: () => null,
}));
vi.mock("../../mobile/orderBook/header", () => ({ Header: () => null }));
vi.mock("../../mobile/orderBook/listBox", () => ({ ListBox: () => null }));
vi.mock("../../desktop/orderBook/depthSelect.desktop", () => ({
  DesktopDepthSelect: () => null,
}));
vi.mock("../../desktop/orderBook/buySellRatio", () => ({
  BuySellRatioSettings: () => null,
}));
vi.mock("../../desktop/orderBook/header.desktop", () => ({
  DesktopHeader: () => null,
}));
vi.mock("../../desktop/orderBook/asks.desktop", () => ({
  InjectableDesktopAsks: () => null,
}));
vi.mock("../../desktop/orderBook/bids.desktop", () => ({
  InjectableDesktopBids: () => null,
}));
vi.mock("../../../../../trading/src/components/base/orderBook", () => ({
  BuySellRatioBar: () => null,
}));
vi.mock("../../../../../trading/src/components/mobile/fundingRate", () => ({
  FundingRateWidget: () => null,
}));
vi.mock(
  "../../../../../trading/src/components/mobile/orderBook/depthSelect",
  () => ({ DepthSelect: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/mobile/orderBook/header",
  () => ({ Header: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/mobile/orderBook/listBox",
  () => ({ ListBox: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/desktop/orderBook/depthSelect.desktop",
  () => ({ DesktopDepthSelect: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/desktop/orderBook/buySellRatio",
  () => ({ BuySellRatioSettings: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/desktop/orderBook/header.desktop",
  () => ({ DesktopHeader: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/desktop/orderBook/asks.desktop",
  () => ({ InjectableDesktopAsks: () => null }),
);
vi.mock(
  "../../../../../trading/src/components/desktop/orderBook/bids.desktop",
  () => ({ InjectableDesktopBids: () => null }),
);

const pad = [NaN, NaN, NaN, NaN];
const ask = [1562.2, 2];
const bid = [1562.1, 3];
const cases: [string, number[][], number[][], string][] = [
  ["no sells", [], [bid], "No sellers"],
  ["padded sells", [pad, pad], [bid, pad], "No sellers"],
  ["no buys", [ask], [], "No buyers"],
  ["padded buys", [pad, ask], [pad], "No buyers"],
  ["empty", [], [], "No orders"],
  ["padding only", [pad], [pad, pad], "No orders"],
  ["crossed", [bid], [ask], "–"],
  ["equal", [bid], [bid], "0%"],
  ["unreadable ask with quantity", [ask, [NaN, 2]], [bid], "–"],
  ["unreadable bid with quantity", [ask], [[NaN, 3], bid], "–"],
  ["invalid even if other side absent", [[NaN, 2]], [], "–"],
  ["infinite", [[Infinity, 2]], [bid], "–"],
  ["zero price", [ask], [[0, 1]], "–"],
  ["positive spread", [pad, [2000, 1], ask], [bid, [1500, 1], pad], "0.0065%"],
  ["skip padding at the inside", [ask, pad], [pad, bid], "0.0065%"],
  ["retain ceiling bias", [[101]], [[99]], "2.0001%"],
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mobile = false;
});

describe.each([
  ["trading-next", DesktopMarkPrice],
  ["trading", LegacyMarkPrice],
] as const)("%s spread", (_, Price) => {
  it.each(cases)("%s", (_, asks, bids, expected) => {
    const view = render(
      <Price
        asks={asks}
        bids={bids}
        markPrice={1562}
        lastPrice={[1562, 1562]}
        symbolInfo={{
          base: "ETH",
          quote: "USDC",
          base_dp: 3,
          quote_dp: 1,
          base_tick: 0.001,
        }}
      />,
    );
    expect(
      view.getByTitle("Spread Ratio of the ask1 and bid1.").textContent,
    ).toBe(expected);
  });
});

describe.each([
  ["trading-next desktop", DesktopOrderBook, false],
  ["trading desktop", LegacyDesktop, false],
  ["trading-next phone", MobileOrderBook, true],
  ["trading phone", LegacyMobile, true],
] as const)("%s", (_, Book, phone) => {
  it("only falls back to the supplied rows when loading has finished", () => {
    mobile = phone;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
      },
    );
    const props = {
      symbol: "PERP_ETH_USDC",
      base: "ETH",
      quote: "USDC",
      symbolInfo: {
        base: "ETH",
        quote: "USDC",
        base_dp: 3,
        quote_dp: 1,
        base_tick: 0.001,
      },
      asks: [],
      bids: [],
      markPrice: 100,
      lastPrice: [100, 100],
      depths: ["1"],
      showBuySellRatio: false,
    };
    const view = render(<Book {...props} isLoading />);
    expect(view.getByRole("progressbar")).toBeDefined();
    expect(view.getAllByText("–")).toHaveLength(phone ? 1 : 2);
    view.rerender(<Book {...props} isLoading asks={[ask]} bids={[bid]} />);
    expect(view.getAllByText("–")).toHaveLength(phone ? 1 : 2);
    view.rerender(<Book {...props} spread={null} />);
    expect(view.getAllByText("–")).toHaveLength(phone ? 1 : 2);
    view.rerender(<Book {...props} />);
    expect(view.getByText("No orders")).toBeDefined();
    view.rerender(<Book {...props} asks={[ask]} />);
    expect(view.getByText("No buyers")).toBeDefined();
    view.rerender(<Book {...props} bids={[bid]} />);
    expect(view.getByText("No sellers")).toBeDefined();
  });
});
