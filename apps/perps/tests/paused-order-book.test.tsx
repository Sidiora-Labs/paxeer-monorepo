// @vitest-environment jsdom
import React, { Profiler } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  observePrices,
  PAUSE_CONFIRM_MS,
} from "../packages/paxeer-backend/src/marketPause";
import { OrderBookWidget } from "../packages/trading-next/src/components/base/orderBook";
import { markets } from "../packages/i18n/src/locale/module/markets";
import { market, ticker } from "./market-window.json";

const book = vi.hoisted(() => ({
  mobile: false,
  subscribe: vi.fn(),
  click: vi.fn(),
}));

vi.mock("@paxeer-network/i18n", async () => {
  const { en } = await import("../packages/i18n/src/locale/en");
  return {
    useTranslation: () => ({
      t: (key: keyof typeof en, values?: { time: string }) =>
        (en[key] ?? key).replace("{{time}}", values?.time ?? ""),
    }),
  };
});
vi.mock("@paxeer-network/ui", async () => {
  const React = await import("react");
  const wrap = React.forwardRef<
    HTMLDivElement,
    React.HTMLAttributes<HTMLDivElement>
  >(({ children, onClick, className }, ref) => (
    <div ref={ref} className={className} onClick={onClick}>
      {children}
    </div>
  ));
  const empty = () => null;
  return {
    Box: wrap,
    Flex: wrap,
    Grid: wrap,
    Text: Object.assign(wrap, { numeral: wrap }),
    Tooltip: wrap,
    TooltipRoot: wrap,
    TooltipTrigger: wrap,
    TooltipContent: empty,
    TooltipArrow: empty,
    SimpleDialog: empty,
    Divider: empty,
    Popover: empty,
    PopoverRoot: empty,
    PopoverContent: empty,
    PopoverTrigger: empty,
    Checkbox: empty,
    Select: { options: empty },
    Picker: empty,
    CaretDownIcon: empty,
    CaretUpIcon: empty,
    ArrowUpShortIcon: empty,
    ArrowDownShortIcon: empty,
    injectable: (component: unknown) => component,
    parseNumber: String,
    cn: (...args: string[]) => args.join(" "),
    useScreen: () => ({ isMobile: book.mobile }),
  };
});
vi.mock("../packages/trading-next/src/components/mobile/fundingRate", () => ({
  FundingRateWidget: () => null,
}));

const levels = {
  asks: [[482, 1, 1, 482]],
  bids: [[462, 2, 2, 924]],
  middlePrice: [471, 472],
  markPrice: ticker.mark_price,
};
const other = ticker.symbol + "_OTHER";
const alternate = { ...levels, asks: [[492, 1, 1, 492]] };
vi.mock("@paxeer-network/hooks", () => ({
  useSymbolsInfo: () => {
    const info = (key: "base" | "quote" | "base_dp" | "quote_dp") =>
      ({ base: market.symbol, quote: "USD", quote_dp: 2, base_dp: 2 })[key];
    return { [ticker.symbol]: info, [other]: info };
  },
  useLocalStorage: (_: string, initial: unknown) => [initial, vi.fn()],
  useOrderStream: () => [[]],
  useOrderbookStream: (symbol: string) => {
    // A subscription retains its last snapshot until the symbol effect runs.
    const snapshot = symbol === other ? alternate : levels;
    const [data, setData] = React.useState(snapshot);
    React.useEffect(() => {
      book.subscribe(symbol);
      setData(snapshot);
    }, [symbol]);
    return [data, { depth: 0.01, onItemClick: book.click }];
  },
}));

afterEach(() => {
  cleanup();
  observePrices([{ ...ticker, price_stale: false }]);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function pause() {
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  const row = { ...ticker, price_time: market.last_updated, price_stale: true };
  act(() => {
    observePrices([row]);
    now.mockReturnValue(PAUSE_CONFIRM_MS);
    observePrices([row]);
  });
  now.mockRestore();
}

it.each(["desktop", "phone"])(
  "%s replaces the book once and restores the same snapshot",
  (layout) => {
    book.mobile = layout === "phone";
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
      },
    );
    vi.setSystemTime(new Date(market.last_updated));
    observePrices([{ ...ticker, price_stale: false }]);
    const frames: string[] = [];
    const panel = (symbol: string) => (
      <Profiler
        id="book"
        onRender={() => frames.push(document.body.textContent ?? "")}
      >
        <OrderBookWidget symbol={symbol} />
      </Profiler>
    );
    const view = render(panel(ticker.symbol));
    const running = view.container.innerHTML;
    const prices = [
      "482",
      "462",
      "472",
      String(ticker.mark_price),
      "65.7%",
      "34.3%",
    ];
    if (!book.mobile) prices.push("4.2373%");
    for (const value of prices)
      expect(screen.getAllByText(value).length).toBeGreaterThan(0);
    const ask = screen.getByText("482");
    fireEvent.click(ask);
    expect(book.click).toHaveBeenCalledWith([482, 1]);

    pause();
    for (const value of prices) expect(screen.queryByText(value)).toBeNull();
    const time =
      new Date(market.last_updated).toISOString().slice(11, 19) + " UTC";
    const reason = markets["markets.pause.since"].replace("{{time}}", time);
    expect(screen.getByRole("status").textContent).toBe(
      reason + " " + markets["markets.pause.resume"],
    );
    expect(ask.isConnected).toBe(false);
    fireEvent.click(ask);
    expect(book.click).toHaveBeenCalledTimes(1);
    act(() => observePrices([{ ...ticker, price_stale: false }]));
    expect(view.container.innerHTML).toBe(running);
    expect(book.subscribe).toHaveBeenCalledTimes(1);

    pause();
    frames.length = 0;
    view.rerender(panel(other));
    expect(screen.getByText("492")).toBeTruthy();
    for (const frame of frames) {
      expect(frame).not.toContain(reason);
      expect(frame).not.toContain("482");
    }
    frames.length = 0;
    view.rerender(panel(ticker.symbol));
    expect(screen.getByRole("status").textContent).toContain(reason);
    for (const frame of frames) expect(frame).not.toContain("492");
  },
);
