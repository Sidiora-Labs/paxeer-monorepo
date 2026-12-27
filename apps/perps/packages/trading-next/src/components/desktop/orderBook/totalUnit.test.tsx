// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopOrderBook } from "./index.desktop";

vi.mock(
  "@paxeer-network/hooks",
  () => import("../../../../../hooks/src/useLocalStorage"),
);
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").pop() }),
}));
vi.mock("@paxeer-network/ui/marketPause", () => ({
  MarketPrice: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../../base/orderBook", () => ({ BuySellRatioBar: () => null }));
vi.mock("./depthSelect.desktop", () => ({ DesktopDepthSelect: () => null }));
vi.mock("./markPrice.desktop", () => ({ DesktopMarkPrice: () => null }));
vi.mock("./buySellRatio", () => ({ BuySellRatioSettings: () => null }));
vi.mock("@paxeer-network/ui", async () => {
  const { Popover } = await import("../../../../../ui/src/popover/popover");
  return {
    Popover,
    Grid: (await import("../../../../../ui/src/grid")).Grid,
    Flex: (await import("../../../../../ui/src/flex")).Flex,
    Box: (await import("../../../../../ui/src/box")).Box,
    Text: {
      numeral: ({ children }: React.PropsWithChildren) => (
        <span>{children}</span>
      ),
    },
    CaretDownIcon: () => null,
    CaretUpIcon: () => null,
    TooltipRoot: ({ children }: React.PropsWithChildren) => children,
    TooltipTrigger: "div",
    TooltipContent: () => null,
    TooltipArrow: () => null,
    cn: (...classes: string[]) => classes.filter(Boolean).join(" "),
    injectable: (component: React.ComponentType) => component,
    parseNumber: String,
  };
});

const legacy = "orderbook_coin_type";
const unit = "orderbook_coin_unit";

function otherTab(key: string, value: string) {
  const oldValue = localStorage.getItem(key);
  const newValue = JSON.stringify(value);
  localStorage.setItem(key, newValue);
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", {
        key,
        oldValue,
        newValue,
        storageArea: localStorage,
      }),
    );
  });
}

function book(base: string, quote = "USDC") {
  const qty = base === "BTC" ? 7 : 9;
  return (
    <DesktopOrderBook
      base={base}
      quote={quote}
      symbol={`PERP_${base}_${quote || "USDC"}`}
      symbolInfo={{ base, quote, base_dp: 3, quote_dp: 2, base_tick: 0.001 }}
      depths={["1"]}
      activeDepth="1"
      asks={[[101, 1, qty, qty * 101]]}
      bids={[[99, 2, qty + 1, (qty + 1) * 99]]}
      markPrice={100}
      lastPrice={[100]}
      showBuySellRatio={false}
    />
  );
}

function checkBook(
  container: HTMLElement,
  labels: string[],
  totals: number[][],
) {
  const headings = within(container).getAllByText(/^total\(/);
  expect(headings.map((el) => el.textContent)).toEqual(
    labels.map((label) => `total(${label})`),
  );
  const rows = container.querySelectorAll(".oui-orderBook-list");
  expect(
    Array.from(rows, (row) =>
      Array.from(row.querySelectorAll("span"), (el) =>
        Number(el.textContent),
      ).slice(2),
    ),
  ).toEqual(totals);
}

function menu(container: HTMLElement, selected: string) {
  fireEvent.click(within(container).getByText(`total(${selected})`));
  const dialog = within(document.body).getByRole("dialog");
  const marks = dialog.querySelectorAll(".oui-bg-base-5");
  expect(Array.from(marks, (el) => el.textContent)).toEqual([
    `total(${selected})`,
  ]);
  return within(dialog);
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("keeps both narrow books local while sharing the selected unit", () => {
  const btc = render(book("BTC")).container;
  const eth = render(book("ETH", "EUR")).container;
  otherTab(legacy, "ETH");
  checkBook(btc, ["BTC"], [[7], [8]]);
  checkBook(eth, ["ETH"], [[9], [10]]);
  fireEvent.click(menu(btc, "BTC").getByText("total(USDL)"));
  expect(localStorage.getItem(unit)).toBe('"quote"');
  expect(localStorage.getItem(legacy)).toBe('"ETH"');
  checkBook(btc, ["USDL"], [[707], [792]]);
  checkBook(eth, ["EUR"], [[909], [990]]);
  fireEvent.click(menu(eth, "EUR").getByText("total(ETH)"));
  expect(localStorage.getItem(unit)).toBe('"base"');
  otherTab(unit, "quote");
  otherTab(legacy, "SOL");
  checkBook(btc, ["USDL"], [[707], [792]]);
  checkBook(eth, ["EUR"], [[909], [990]]);
  otherTab(unit, "base");
  checkBook(btc, ["BTC"], [[7], [8]]);
  checkBook(eth, ["ETH"], [[9], [10]]);
});

it("shows both local totals at the wide breakpoint despite storage events", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 360,
  } as DOMRect);
  const btc = render(book("BTC")).container;
  const eth = render(book("ETH", "EUR")).container;
  for (const value of ["quote", "base"]) {
    otherTab(unit, value);
    otherTab(legacy, "SOL");
    checkBook(
      btc,
      ["BTC", "USDL"],
      [
        [7, 707],
        [8, 792],
      ],
    );
    checkBook(
      eth,
      ["ETH", "EUR"],
      [
        [9, 909],
        [10, 990],
      ],
    );
    expect(btc.querySelector("[aria-haspopup]")).toBeNull();
  }
});

it.each([
  ['"USDC"', "USDL"],
  ['"BTC"', "BTC"],
  ['"ETH"', "BTC"],
  ["broken", "BTC"],
  ['"rubbish"', "BTC"],
])("reads the old preference %s without changing it", (stored, label) => {
  localStorage.setItem(legacy, stored);
  const { container } = render(book("BTC"));
  checkBook(container, [label], label === "BTC" ? [[7], [8]] : [[707], [792]]);
  menu(container, label);
  expect(localStorage.getItem(legacy)).toBe(stored);
});

it.each([
  ['"USDC"', '"quote"', "USDL"],
  ['"BTC"', '"base"', "BTC"],
  [null, null, "BTC"],
])("waits for the quote before migrating %s", (stored, expected, label) => {
  if (stored !== null) localStorage.setItem(legacy, stored);
  const { container, rerender } = render(book("BTC", ""));
  checkBook(container, ["BTC"], [[7], [8]]);
  expect.soft(localStorage.getItem(unit)).toBeNull();

  rerender(book("BTC"));
  checkBook(container, [label], label === "BTC" ? [[7], [8]] : [[707], [792]]);
  expect(localStorage.getItem(unit)).toBe(expected);
  expect(localStorage.getItem(legacy)).toBe(stored);
});

it("keeps a base choice made while the quote is loading", () => {
  localStorage.setItem(legacy, '"USDC"');
  const { container, rerender } = render(book("BTC", ""));
  fireEvent.click(menu(container, "BTC").getByText("total(BTC)"));
  expect(localStorage.getItem(unit)).toBe('"base"');
  rerender(book("BTC"));
  checkBook(container, ["BTC"], [[7], [8]]);
  expect(localStorage.getItem(unit)).toBe('"base"');
  expect(localStorage.getItem(legacy)).toBe('"USDC"');
});

it("keeps a migrated quote choice when an older tab writes before a symbol remount", () => {
  localStorage.setItem(legacy, '"USDC"');
  const view = render(book("BTC"));
  otherTab(legacy, "SOL");
  checkBook(view.container, ["USDL"], [[707], [792]]);
  const writes = vi.spyOn(Storage.prototype, "setItem");
  view.rerender(React.cloneElement(book("ETH", "EUR"), { key: "ETH" }));
  expect(writes).not.toHaveBeenCalled();
  checkBook(view.container, ["EUR"], [[909], [990]]);
});

it.each(["base", "quote"])(
  "keeps %s on a market change without writing",
  (choice) => {
    localStorage.setItem(legacy, '"USDC"');
    localStorage.setItem(unit, JSON.stringify(choice));
    const writes = vi.spyOn(Storage.prototype, "setItem");
    const view = render(book("BTC"));
    view.rerender(book("ETH", "EUR"));
    expect(writes).not.toHaveBeenCalled();
    const label = choice === "quote" ? "EUR" : "ETH";
    checkBook(
      view.container,
      [label],
      choice === "quote" ? [[909], [990]] : [[9], [10]],
    );
    menu(view.container, label);
  },
);
