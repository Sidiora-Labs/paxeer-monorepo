// @vitest-environment jsdom
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopMarkPrice } from "./markPrice.desktop";
import { DesktopMarkPrice as LegacyMarkPrice } from "../../../../../trading/src/components/desktop/orderBook/markPrice.desktop";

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
  Box: "div",
  Flex: "div",
  useScreen: () => ({ isMobile: false }),
}));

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

afterEach(cleanup);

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
