// @vitest-environment jsdom
import React from "react";
import { EventEmitter } from "node:events";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OrderSide, OrderType } from "@paxeer-network/types";

// The first tab imports the form and its dependencies inside the test.
vi.setConfig({ testTimeout: 20000 });

const sideKey = "paxeer-network-order-entry-order-side";
const typeKey = "paxeer-network-order-entry-order-type";
const unitKey = "paxeerNetwork_order_total_type";
const limitKey = "paxeer-network-slippage";
const btc = "PERP_BTC_USDC";
const eth = "PERP_ETH_USDC";
const events = new EventEmitter();
let isMobile = true;
const snapshot = {
  address: "connected",
  freeCollateral: 100,
  markets: [
    {
      symbol: "BTC",
      mark_price: 10,
      index_price: 10,
      price_updated_at: Date.now(),
    },
    { symbol: "ETH", mark_price: 20 },
  ],
  positions: [],
  leverage: {},
};
const submit = vi.fn(async (_options: { order: Record<string, unknown> }) => ({
  success: true,
  data: {},
}));
const chart = vi.fn(async () => ({}));
const batch = vi.fn(async (_body: { orders: { reduce_only: boolean }[] }) => ({
  data: { block_number: "1" },
}));

// Keep the entry, its store and the form controls. Stop at the trading boundary.
vi.mock("../../hooks/src/native/useNativeOrderEntry", () => ({
  useNativeOrderEntry: (order: Record<string, unknown>) => ({
    helper: { validate: async () => {} },
    // Native submission overlays the values captured at press on the form order.
    submit: (options?: { order?: Partial<typeof order> }) =>
      submit({ ...options, order: { ...order, ...options?.order } }),
    maxQty: 1000,
    symbolLeverage: 5,
  }),
}));
vi.mock("../../hooks/src/next/useOrderEntry/useOrderEntity", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/runtime", () => ({
  getNativeSnapshot: () => snapshot,
  subscribeNativeSnapshot: () => () => {},
}));
vi.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  nativeSymbols: () => [],
  toNativeSymbol: (s: string) => s.split("_")[1],
  nativeLotSize: () => 1n,
}));
vi.mock("@paxeer-network/paxeer-backend/nativeTrading", () => ({
  nativeMarketId: () => 1n,
  planNativeOrder: () => ({}),
  nativeOrderFunding: () => ({ source: "margin", requiredAmount: 1n }),
  prepareNativeQuote: async () => ({ id: "quote", plan: {} }),
}));
vi.mock(
  "@paxeer-network/paxeer-backend/hooks/perps/useSidPaxMarketStream",
  () => ({
    useObservedBookPrice: () => undefined,
  }),
);
vi.mock("@paxeer-network/paxeer-backend/core/net/realtime", () => ({
  isPageActive: () => true,
}));
vi.mock("@paxeer-network/paxeer-backend/nativeOrderPlan", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats", () => ({
  holdPositionsForReplacement: () => () => {},
  readClosedStateAt: async () => ({ positions: [], freeCollateral: 100 }),
}));
vi.mock("@paxeer-network/paxeer-backend/marketPause", () => ({
  marketPause: () => false,
  useMarketPause: () => false,
  canReduceAtLimit: () => false,
  isLimitReduction: () => false,
}));
vi.mock("@paxeer-network/react-app", () => ({
  useCanTrade: () => true,
  useDataTap: (v: unknown) => v,
  useOrderEntryFormErrorMsg: () => ({ getErrorMsg: () => "" }),
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("@paxeer-network/ui", () => {
  const wrap = ({ children, onClick }: any) => (
    <span onClick={onClick}>{children}</span>
  );
  const button = ({ children, onClick, "data-testid": testid }: any) => (
    <button data-testid={testid} onClick={onClick}>
      {children}
    </button>
  );
  return {
    Button: button,
    ThrottledButton: button,
    Box: wrap,
    Flex: wrap,
    Text: Object.assign(wrap, { numeral: wrap }),
    Divider: () => null,
    EditIcon: () => null,
    ExclamationFillIcon: () => null,
    Input: () => null,
    Tips: () => null,
    injectable: (component: unknown) => component,
    inputFormatter: { dpFormatter: vi.fn() },
    cn: () => "",
    cue: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn() },
    useScreen: () => ({ isMobile, isDesktop: !isMobile }),
    useSubmissionWaiting: () => ({}),
    SimpleSheet: ({ open, title, children }: any) =>
      open && (
        <section>
          <h1>{title}</h1>
          {children}
        </section>
      ),
    SimpleDialog: ({ open, actions, children }: any) =>
      open && (
        <div>
          {children}
          <button onClick={actions.primary.onClick}>save</button>
        </div>
      ),
    Select: {
      options: ({ testid, value, options, onValueChange }: any) => (
        <select
          data-testid={testid ?? "unit"}
          data-selected={value}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
        >
          {options.map((o: any) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ),
    },
  };
});
vi.mock("@paxeer-network/ui-connector", () => ({
  AuthGuard: ({ children }: any) => children,
}));
vi.mock("@paxeer-network/ui/marketPause", () => ({ PauseWarning: () => null }));
vi.mock("@paxeer-network/ui-tpsl", () => ({}));
vi.mock(
  "../../trading-next/src/components/mobile/bottomNavBar/balance",
  () => ({ BalanceWidget: () => null }),
);
vi.mock("../../trading-next/src/provider/tradingPageContext", () => ({
  useTradingPageContext: () => ({ symbol: btc }),
}));
vi.mock("./components/customInput", () => ({
  CustomInput: React.forwardRef<HTMLInputElement, any>(
    ({ id, prefix, value, onChange }, ref) => (
      <>
        {prefix}
        <input
          ref={ref}
          data-testid={id}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      </>
    ),
  ),
}));
vi.mock("./components/header/LeverageBadge", () => ({
  LeverageBadge: () => null,
}));
vi.mock("./components/available", () => ({ Available: () => null }));
vi.mock("./components/quantitySlider", () => ({ QuantitySlider: () => null }));
vi.mock("./components/fee", () => ({ FeesWidget: () => null }));
vi.mock("./components/reduceOnlySwitch", () => ({
  ReduceOnlySwitch: () => null,
}));
vi.mock("./components/additional/additionalConfigButton", () => ({}));
vi.mock("./components/additional/additionalInfo", () => ({
  AdditionalInfo: () => null,
}));
vi.mock("./components/additional/pinButton", () => ({ PinButton: () => null }));
vi.mock("./components/advancedTPSLResult", () => ({}));
vi.mock("./components/dialog/confirm.ui", () => ({}));
vi.mock("./components/dialog/limitPriceWarning", () => ({
  getLimitPriceWarning: () => null,
}));
vi.mock("./components/dialog/permissionlessMarketNotice.ui", () => ({}));
vi.mock("./components/dialog/scaledOrderConfirm", () => ({}));
vi.mock("./components/tpsl", () => ({}));
vi.mock("./components/orderInput/limit/bboOrderTypeSelect", () => ({}));
vi.mock("./components/orderInput/limit/limitPriceSuffix", () => ({
  LimitPriceSuffix: () => null,
}));
vi.mock("./components/orderInput/scaledOrder", () => ({}));
vi.mock("./components/orderInput/trailingStop", () => ({}));
vi.mock("./hooks/useAskAndBid", () => ({ useAskAndBid: () => [] }));

// A fresh module graph models a new tab sharing the same browser storage.
async function openTab() {
  vi.resetModules();
  vi.doMock("@paxeer-network/hooks", async () => ({
    ...(await import("../../hooks/src/next/useOrderEntry")),
    ...(await import("../../hooks/src/shared/useMemoizedFn")),
    ...(await import("../../hooks/src/useLocalStorage")),
    ...(await import("../../hooks/src/useBoolean")),
    ...(await import("../../hooks/src/slippage")),
    ...(await import("../../hooks/src/limitPriceWarningRules")),
    useEventEmitter: () => events,
    usePaxeerNetworkContext: () => ({}),
    useTrack: () => ({}),
    useAccount: () => ({}),
    useMarginModeBySymbol: () => ({ marginMode: "CROSS" }),
    useMarginRatio: () => ({}),
    useComputedLTV: () => 0,
    useConvertThreshold: () => ({}),
    useTpslPriceChecker: () => null,
    useGetEstLiqPrice: () => null,
    ERROR_MSG_CODES: { SL_PRICE_ERROR: "SL_PRICE_ERROR" },
    utils: { formatNumber: String },
    useOrderEntry_deprecated: () => ({ onSubmit: chart }),
    useSubAccountMutation: () => [batch],
    usePositionStream: () => [{ rows: [] }],
    useMarkPrice: () => ({ data: 10 }),
    useSymbolsInfo: () => ({
      [btc]: (key: string) => (key === "base_max" ? 100 : 0),
    }),
  }));
  vi.doMock(
    "@paxeer-network/ui-order-entry",
    () => import("./orderEntry.widget"),
  );
  const { OrderBookAndEntry } =
    await import("../../trading-next/src/components/mobile/orderBookAndEntry/orderBookAndEntry.ui");
  const { useOrderStore } =
    await import("../../hooks/src/next/useOrderEntry/orderEntry.store");
  const sheet = (symbol: string) => (
    <OrderBookAndEntry layout="right" symbol={symbol} />
  );
  const view = render(sheet(btc));
  return {
    view,
    store: useOrderStore,
    changeMarket: () => view.rerender(sheet(eth)),
    book: () =>
      act(() => {
        events.emit("orderbook:item:click", [10]);
      }),
  };
}

function remote(key: string, value: string) {
  const newValue = JSON.stringify(value);
  localStorage.setItem(key, newValue);
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
}
const field = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const change = (id: string, value: string) =>
  fireEvent.change(field(id), { target: { value } });
const type = "oui-testid-orderEntry-orderType-button";
const total = "order_total_input";
const title = () => screen.getByRole("heading").textContent;

beforeEach(() => {
  snapshot.markets[0].index_price = 10;
  snapshot.markets[0].price_updated_at = Date.now();
  isMobile = true;
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  localStorage.clear();
  localStorage.setItem("paxeerNetwork_order_confirm", "false");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps the phone title and Buy draft together across an external Sell and market change", async () => {
  const tab = await openTab();
  tab.book();
  change(total, "20");
  remote(sideKey, "SELL");
  expect.soft(title()).toBe("common.buy BTC");
  expect(field(total).value).toBe("20");
  expect(screen.getByText("orderEntry.buyLong")).toBeTruthy();
  const sides: string[] = [];
  const unsubscribe = tab.store.subscribe(({ entry }) =>
    sides.push(entry.side),
  );
  tab.changeMarket();
  unsubscribe();
  expect.soft(sides).not.toContain(OrderSide.SELL);
  expect(title()).toBe("common.buy ETH");
  expect(screen.getByText("orderEntry.buyLong")).toBeTruthy();
});

it("tracks bar, switch and direct changes to the form even without storage", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const tab = await openTab();
  fireEvent.click(screen.getAllByText("common.sell").at(-1)!);
  expect.soft(title()).toBe("common.sell BTC");
  expect(screen.getByText("orderEntry.sellShort")).toBeTruthy();
  fireEvent.click(field("oui-testid-orderEntry-side-buy-button"));
  expect(title()).toBe("common.buy BTC");
  act(() => tab.store.getState().actions.updateOrder({ side: OrderSide.SELL }));
  tab.book();
  expect(title()).toBe("common.sell BTC");
});

function editLimit() {
  fireEvent.click(screen.getByText("1%"));
  fireEvent.click(screen.getByText("0.1%"));
  fireEvent.click(screen.getByText("save"));
}

it("keeps the displayed and submitted limit across another tab's edit and a market change", async () => {
  const tab = await openTab();
  tab.book();
  change(type, OrderType.MARKET);
  change(total, "20");
  editLimit();
  expect(localStorage.getItem(limitKey)).toBe('"0.1"');
  remote(limitKey, "2");
  expect.soft(screen.queryByText("0.1%")).toBeTruthy();
  expect(field(total).value).toBe("20");
  await act(async () => {
    fireEvent.click(screen.getByText("orderEntry.buyLong"));
  });
  expect.soft(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      order: expect.objectContaining({
        slippage: 0.1,
        order_quantity: "2.00000000",
      }),
    }),
  );
  tab.changeMarket();
  expect(screen.getByText("0.1%")).toBeTruthy();
  change(total, "20");
  await act(async () => {
    fireEvent.click(screen.getByText("orderEntry.buyLong"));
  });
  expect(submit).toHaveBeenLastCalledWith(
    expect.objectContaining({
      order: expect.objectContaining({
        slippage: 0.1,
        order_quantity: "1.00000000",
      }),
    }),
  );
});

it.each(["reversal", "native reversal", "chart"])(
  "sends the form limit on a %s with a previously mounted handler",
  async (path) => {
    snapshot.markets[0].index_price = 9;
    const tab = await openTab();
    tab.book();
    change(type, OrderType.MARKET);
    const { default: useSendOrder } =
      await import("../../ui-tradingview/src/tradingviewAdapter/hooks/useSendOrder");
    const { useReversePositionScript } =
      await import("../../ui-positions/src/components/reversePosition/reversePosition.script");
    const { result } = renderHook(() => ({
      ...useSendOrder(btc),
      ...useReversePositionScript({
        position: {
          symbol: btc,
          position_qty: 5,
          position_id: path === "native reversal" ? "7" : undefined,
        } as any,
      }),
    }));
    const { sendMarketOrder, reversePosition } = result.current;
    editLimit();
    expect(screen.getByText("0.1%")).toBeTruthy();
    remote(limitKey, "3");
    if (path === "chart") {
      await sendMarketOrder({ order_quantity: "2" });
      expect(chart).toHaveBeenCalledWith(
        expect.objectContaining({ slippage: 0.1 }),
      );
    } else {
      await act(async () => {
        await reversePosition();
      });
      expect(batch).toHaveBeenCalledTimes(path === "native reversal" ? 2 : 1);
      const orders = batch.mock.calls.flatMap(([body]) => body.orders);
      expect(orders[0].reduce_only).toBe(true);
      expect(orders[0]).not.toHaveProperty("slippage");
      expect(orders[1]).toMatchObject({ reduce_only: false, slippage: 0.1 });
    }
  },
);

it("keeps the size unit and next digit at 5x leverage, including on the next market", async () => {
  const tab = await openTab();
  tab.book();
  change(total, "20");
  remote(unitKey, "initialMargin");
  expect(field("unit").value).toBe("orderSize");
  expect(field(total).value).toBe("20");
  change(total, "201");
  expect(tab.store.getState().entry.total).toBe("201");
  tab.changeMarket();
  expect(field("unit").value).toBe("orderSize");
  expect(field(total).value).toBe("");
});

it("uses this tab's order type on the next market and after a layout remount", async () => {
  const tab = await openTab();
  tab.book();
  change(total, "20");
  remote(typeKey, OrderType.MARKET);
  expect(field(type).value).toBe(OrderType.LIMIT);
  expect(field(total).value).toBe("20");
  // Even a transient Market entry here could start a quote for the wrong type.
  const types: string[] = [];
  const unsubscribe = tab.store.subscribe(({ entry }) =>
    types.push(entry.order_type),
  );
  tab.changeMarket();
  unsubscribe();
  expect(types).not.toContain(OrderType.MARKET);
  expect(field(type).value).toBe(OrderType.LIMIT);
  tab.view.unmount();
  isMobile = false;
  const { OrderEntryWidget } = await import("./orderEntry.widget");
  render(<OrderEntryWidget symbol={eth} />);
  expect(
    field("oui-testid-orderEntry-orderType-limit").getAttribute("aria-pressed"),
  ).toBe("true");
});

it("opens and submits Buy Limit without reading a stored Sell or Market", async () => {
  localStorage.setItem(sideKey, JSON.stringify(OrderSide.SELL));
  localStorage.setItem(typeKey, JSON.stringify(OrderType.MARKET));
  const read = vi.spyOn(Storage.prototype, "getItem");
  const tab = await openTab();
  // A book tap can switch Market to Limit, so check the draft before it.
  expect.soft(tab.store.getState().entry).toMatchObject({
    side: OrderSide.BUY,
    order_type: OrderType.LIMIT,
  });
  expect.soft(field(type).value).toBe(OrderType.LIMIT);
  expect.soft(read).not.toHaveBeenCalledWith(sideKey);
  expect.soft(read).not.toHaveBeenCalledWith(typeKey);
  expect.soft(localStorage.getItem(sideKey)).toBeNull();
  expect.soft(localStorage.getItem(typeKey)).toBeNull();
  expect(localStorage.getItem("paxeerNetwork_order_confirm")).toBe("false");
  tab.book();
  expect(title()).toBe("common.buy BTC");
  change(total, "20");
  await act(async () => {
    fireEvent.click(screen.getByText("orderEntry.buyLong"));
  });
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      order: expect.objectContaining({
        side: OrderSide.BUY,
        order_type: OrderType.LIMIT,
      }),
    }),
  );
});

it("keeps a local Sell Market across markets but starts a fresh tab on Buy Limit", async () => {
  const remove = vi.spyOn(Storage.prototype, "removeItem");
  const tab = await openTab();
  fireEvent.click(screen.getAllByText("common.sell").at(-1)!);
  change(type, OrderType.MARKET);
  tab.changeMarket();
  expect(title()).toBe("common.sell ETH");
  expect(tab.store.getState().entry.side).toBe(OrderSide.SELL);
  expect(field(type).value).toBe(OrderType.MARKET);
  expect(remove.mock.calls.flat().sort()).toEqual([sideKey, typeKey]);
  tab.view.unmount();
  const next = await openTab();
  expect(next.store.getState().entry).toMatchObject({
    side: OrderSide.BUY,
    order_type: OrderType.LIMIT,
  });
});

it("writes only the size unit and slippage and restores both in another tab", async () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  const tab = await openTab();
  fireEvent.click(screen.getAllByText("common.sell").at(-1)!);
  change(type, OrderType.MARKET);
  change("unit", "initialMargin");
  editLimit();
  expect.soft(write).not.toHaveBeenCalledWith(sideKey, expect.anything());
  expect.soft(write).not.toHaveBeenCalledWith(typeKey, expect.anything());
  expect(
    [sideKey, typeKey, unitKey, limitKey].map((k) => localStorage.getItem(k)),
  ).toEqual([null, null, '"initialMargin"', '"0.1"']);
  tab.view.unmount();
  const next = await openTab();
  expect(next.store.getState().entry.side).toBe(OrderSide.BUY);
  expect(field(type).value).toBe(OrderType.LIMIT);
  expect(field("unit").value).toBe("initialMargin");
  change(type, OrderType.MARKET);
  expect(screen.getByText("0.1%")).toBeTruthy();
});

it("keeps a local Sell and Stop Limit on remount while layout still follows storage", async () => {
  const tab = await openTab();
  const { useOrderBookAndEntryScript } =
    await import("../../trading-next/src/components/mobile/orderBookAndEntry/orderBookAndEntry.script");
  const layout = renderHook(useOrderBookAndEntryScript);
  fireEvent.click(screen.getAllByText("common.sell").at(-1)!);
  change(type, OrderType.STOP_LIMIT);
  change("unit", "initialMargin");
  change("order_margin_input", "12");
  expect(tab.store.getState().entry.total).toBe("60");
  remote(sideKey, "BUY");
  remote(typeKey, "MARKET");
  remote(unitKey, "orderSize");
  remote("paxeerNetwork_mweb_order_entry_side_markets_layout", "left");
  act(() => {
    window.dispatchEvent(new Event("storage"));
  });
  expect(layout.result.current.layout).toBe("left");
  expect.soft(title()).toBe("common.sell BTC");
  expect.soft(field("unit").value).toBe("initialMargin");
  tab.book();
  expect.soft(title()).toBe("common.sell BTC");
  tab.changeMarket();
  expect.soft(title()).toBe("common.sell ETH");
  tab.view.unmount();
  isMobile = false;
  const { OrderEntryWidget } = await import("./orderEntry.widget");
  const desktop = render(<OrderEntryWidget symbol={eth} />);
  expect(screen.getByText("orderEntry.sellShort")).toBeTruthy();
  expect(field("oui-testid-orderEntry-orderType-advanced-select").value).toBe(
    OrderType.STOP_LIMIT,
  );
  expect(field("unit").value).toBe("initialMargin");
  desktop.unmount();
  isMobile = true;
  const next = await openTab();
  expect(next.store.getState().entry.side).toBe(OrderSide.BUY);
  expect(field(type).value).toBe(OrderType.LIMIT);
  expect(field("unit").value).toBe("orderSize");
});

it.each(["invalid", "denied"])(
  "defaults safely with %s storage and still allows edits",
  async (mode) => {
    if (mode === "invalid") {
      localStorage.setItem(sideKey, '"other"');
      localStorage.setItem(typeKey, '"IOC"');
      localStorage.setItem(unitKey, '"other"');
      localStorage.setItem(limitKey, "3.1");
    } else {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new Error("denied");
      });
    }
    const tab = await openTab();
    tab.book();
    expect(title()).toBe("common.buy BTC");
    expect(tab.store.getState().entry.side).toBe(OrderSide.BUY);
    expect(field(type).dataset.selected).toBe("LIMIT");
    expect(field("unit").dataset.selected).toBe("orderSize");
    fireEvent.click(field("oui-testid-orderEntry-side-sell-button"));
    change(type, OrderType.MARKET);
    expect(tab.store.getState().entry).toMatchObject({
      side: OrderSide.SELL,
      order_type: OrderType.MARKET,
    });
    editLimit();
    expect(screen.getByText("0.1%")).toBeTruthy();
  },
);

it("keeps both layouts on the same unit and limit after a settings edit", async () => {
  const tab = await openTab();
  tab.book();
  change(type, "MARKET");
  const { OrderEntryWidget } = await import("./orderEntry.widget");
  render(<OrderEntryWidget symbol={btc} />);
  const units = screen.getAllByTestId("unit") as HTMLSelectElement[];
  fireEvent.change(units[1], { target: { value: "initialMargin" } });
  fireEvent.click(screen.getAllByText("1%")[1]);
  fireEvent.click(screen.getByText("0.1%"));
  fireEvent.click(screen.getByText("save"));
  expect(units.map((node) => node.value)).toEqual([
    "initialMargin",
    "initialMargin",
  ]);
  expect(screen.getAllByText("0.1%")).toHaveLength(2);
  remote(unitKey, "orderSize");
  remote(limitKey, "2");
  expect(units.map((node) => node.value)).toEqual([
    "initialMargin",
    "initialMargin",
  ]);
  expect(screen.getAllByText("0.1%")).toHaveLength(2);
});

it.each(["0", "3", '"0.25"', "-1", "4", "broken"])(
  "retains the initial slippage for %s",
  async (raw) => {
    localStorage.setItem(limitKey, raw);
    const tab = await openTab();
    tab.book();
    change(type, "MARKET");
    const shown =
      ({ "0": "0%", "3": "3%", '"0.25"': "0.25%" } as Record<string, string>)[
        raw
      ] ?? "1%";
    expect(screen.getByText(shown)).toBeTruthy();
    remote(limitKey, "2");
    expect(screen.getByText(shown)).toBeTruthy();
  },
);

it("closes from the position row in one press during a price gap", async () => {
  snapshot.markets[0].index_price = 9;
  const tab = await openTab();
  tab.book();
  change(type, OrderType.MARKET);
  const close = vi.fn(async () => true);
  vi.doMock(
    "../../ui-positions/src/components/positions/positionsRowContext",
    () => ({
      usePositionsRowContext: () => ({
        position: { symbol: btc, position_qty: 5, mark_price: 10 },
        quantity: "5",
        type: OrderType.MARKET,
        onSubmit: close,
      }),
    }),
  );
  vi.doMock("../../ui-positions/src/provider/symbolContext", () => ({
    useSymbolContext: () => ({ base_dp: 4, quote_dp: 2 }),
  }));
  const { useClosePositionScript } =
    await import("../../ui-positions/src/components/positions/closePosition/closePosition.script");
  const { result } = renderHook(() => useClosePositionScript({}));
  await act(async () => {
    await result.current.onDoubleConfirm();
  });
  expect(close).toHaveBeenCalledOnce();
  expect(result.current.dialogOpen).toBe(false);
});
