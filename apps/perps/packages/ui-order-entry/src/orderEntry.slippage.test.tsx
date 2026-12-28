// @vitest-environment jsdom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  OrderSide,
  OrderType,
  type PaxeerNetworkOrder,
} from "@paxeer-network/types";
import { useOrderEntry } from "../../hooks/src/next/useOrderEntry/useOrderEntry";
import { SLIPPAGE_STORAGE_KEY } from "../../hooks/src/slippage";
import { OrderEntry, type OrderEntryProps } from "./orderEntry.ui";
import type { OrderEntrySubmitSectionProps } from "./components/orderEntry.injectabled";
import { useOrderStore } from "../../hooks/src/next/useOrderEntry/orderEntry.store";
import { OrderConfirmDialog } from "./components/dialog/confirm.ui";

const { market, book, show, send, wallet } = vi.hoisted(() => ({
  market: {
    symbol: "PAX",
    mark_price: 3,
    index_price: 3 as number | undefined,
    price_updated_at: Date.now(),
  },
  book: { asks: 0, bids: 0 },
  wallet: { enabled: false, fillable: 5n },
  show: vi.fn(),
  send: vi.fn(async () => ({ success: true, data: {} })),
}));

vi.mock("@paxeer-network/paxeer-backend/core/wagmi", () => ({
  wagmiConfig: {},
}));
vi.mock("@paxeer-network/paxeer-backend/core/wallet/embedded", () => ({}));
vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getPreflightEndpointClients: () => [],
  getEndpointClients: () => [],
  getWalletClient: vi.fn(),
  getSubmissionClient: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/runtime", async (original) => {
  const snapshot = {
    markets: [market],
    marketCatalog: [],
    positions: [],
    leverage: {},
    walletBalances: { USDC: "100000" },
    get address() {
      return wallet.enabled
        ? "0x0000000000000000000000000000000000000001"
        : null;
    },
    get freeCollateral() {
      return wallet.enabled ? 0 : 100000;
    },
    feeTier: null,
  };
  return {
    ...(await original<object>()),
    getNativeSnapshot: () => snapshot,
    subscribeNativeSnapshot: () => () => {},
  };
});
vi.mock("@paxeer-network/paxeer-backend/nativeTrading", async (original) => {
  const trading =
    await original<
      typeof import("@paxeer-network/paxeer-backend/nativeTrading")
    >();
  return {
    ...trading,
    prepareNativeQuote: async (
      order: Parameters<typeof trading.nativeOrderKey>[0],
      _mark: number,
      leverage: number,
    ) => ({
      id: "quote",
      ...(wallet.enabled && {
        estimated: true,
        terms: {
          price: 3015000000000000000n,
          allowance: 0n,
          fillable: wallet.fillable * 10n ** 18n,
          funding: {
            source: "wallet",
            depositAmount: 7634316n,
            requiredAmount: 7634316n,
            reserveAmount: 127566n,
          },
        },
      }),
      key: trading.nativeOrderKey(order, leverage),
      timestamp: Date.now(),
      quote: {
        entryPrice: 3n * 10n ** 18n,
        liquidationPrice: 0n,
        priceImpact: 0n,
      },
    }),
    executeNativeOrder: send,
  };
});
vi.mock(
  "@paxeer-network/paxeer-backend/hooks/perps/useSidPaxMarketStream",
  () => ({
    useObservedBookPrice: (symbol: string, side: keyof typeof book) =>
      symbol === "PAX" ? book[side] : undefined,
  }),
);
vi.mock("@paxeer-network/hooks", async () => ({
  ...(await import("../../hooks/src/limitPriceWarningRules")),
  useMarkPriceBySymbol: () => market.mark_price,
  usePositionStream: () => [{ rows: [] }],
  ...(await import("../../hooks/src/next/useOrderEntry")),
  ...(await import("../../hooks/src/useLocalStorage")),
  ...(await import("../../hooks/src/shared/useMemoizedFn")),
  useBoolean: () => [false, {}],
  usePaxeerNetworkContext: () => ({}),
  useEventEmitter: () => ({ emit: vi.fn() }),
  utils: { formatNumber: String },
  ERROR_MSG_CODES: { SL_PRICE_ERROR: "sl" },
}));
vi.mock("@paxeer-network/i18n", async () => {
  const { orderEntry } =
    await import("../../i18n/src/locale/module/orderEntry");
  const t = (key: keyof typeof orderEntry, values?: Record<string, string>) =>
    (orderEntry[key] ?? key).replace(
      /{{(\w+)}}/g,
      (_, name) => values?.[name] ?? "",
    );
  return { i18n: { t }, useTranslation: () => ({ t }) };
});
vi.mock("@paxeer-network/ui/marketPause", () => ({ PauseWarning: () => null }));
vi.mock("@paxeer-network/paxeer-backend/region", () => ({
  useRegionBlock: () => ({ regionBlocked: false }),
}));
vi.mock("./components/symbolBadge", () => ({ SymbolBadge: () => null }));
vi.mock("@paxeer-network/react-app", () => ({
  useOrderEntryFormErrorMsg: () => ({}),
}));
vi.mock("@paxeer-network/ui", () => {
  const wrapper = ({ children }: React.PropsWithChildren) => children;
  return {
    Button: ({
      children,
      onClick,
      disabled,
    }: React.ComponentProps<"button">) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    Badge: wrapper,
    Grid: wrapper,
    Checkbox: () => null,
    registerSimpleDialog: vi.fn(),
    textVariants: () => "",
    Box: wrapper,
    Flex: wrapper,
    Text: Object.assign(wrapper, { numeral: wrapper, formatted: wrapper }),
    SimpleSheet: () => null,
    SimpleDialog: () => null,
    EditIcon: () => null,
    Divider: () => null,
    useScreen: () => ({}),
    cn: () => "",
    cue: vi.fn(),
    modal: { show, updateArgs: vi.fn() },
    toast: { success: vi.fn(), error: vi.fn() },
  };
});
vi.mock("@paxeer-network/ui-connector", () => ({
  AuthGuard: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@paxeer-network/ui-tpsl", () => ({}));
vi.mock("./components/header", () => ({ OrderEntryHeader: () => null }));
vi.mock("./components/orderInput", () => ({ OrderInput: () => null }));
vi.mock("./components/orderEntryProvider", () => ({
  OrderEntryProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("./components/orderEntry.injectabled", async () => {
  const { SlippageUI } = await import("./components/slippage/slippage.ui");
  return {
    OrderEntryBodyInjectabled: ({ children }: React.PropsWithChildren) =>
      children,
    OrderEntryQuantitySliderInjectabled: () => null,
    OrderEntryAvailableInjectabled: () => null,
    OrderEntrySubmitSectionInjectabled: ({
      assetInfo,
      onSubmit,
      buttonLabel,
    }: OrderEntrySubmitSectionProps) => (
      <>
        <SlippageUI {...assetInfo} />
        <input onChange={(e) => assetInfo.setSlippage(e.target.value)} />
        <button data-testid="submit" onClick={onSubmit}>
          {buttonLabel}
        </button>
      </>
    ),
  };
});
vi.mock("./components/slippage/components/slippageEditor", () => ({
  SlippageEditor: () => null,
}));
vi.mock("./components/dialog/permissionlessMarketNotice.ui", () => ({}));
vi.mock("./components/dialog/scaledOrderConfirm", () => ({}));
vi.mock("./components/reduceOnlySwitch", () => ({
  ReduceOnlySwitch: () => null,
}));
vi.mock("./components/additional/additionalInfo", () => ({
  AdditionalInfo: () => null,
}));
vi.mock("./components/additional/pinButton", () => ({ PinButton: () => null }));
vi.mock("./components/additional/additionalConfigButton", () => ({}));
vi.mock("./components/advancedTPSLResult", () => ({}));
vi.mock("./components/tpsl", () => ({}));
vi.mock("./utils", () => ({ isBBOOrder: () => false }));

function Form({
  symbol = "PERP_PAX_USDC",
  position = 0,
}: {
  symbol?: string;
  position?: number;
}) {
  const entry = useOrderEntry(symbol, {
    initialOrder: { side: OrderSide.BUY, order_type: OrderType.MARKET },
  });
  const props = {
    ...entry,
    symbol,
    currentPosition: position,
    side: entry.formattedOrder.side,
    manualSetOrderValue: entry.setValue,
    setOrderValues: entry.setValues,
    currentFocusInput: React.useRef(null),
  } as OrderEntryProps;
  return (
    <>
      <button onClick={() => entry.setValue("order_quantity", "5")}>
        Size
      </button>
      <OrderEntry {...props} />
    </>
  );
}

function changeInOtherTab(limit: string) {
  const key = SLIPPAGE_STORAGE_KEY;
  const newValue = JSON.stringify(limit);
  const oldValue = localStorage.getItem(key);
  localStorage.setItem(key, newValue);
  const init = { key, oldValue, newValue, storageArea: localStorage };
  fireEvent(window, new StorageEvent("storage", init));
}

afterEach(() => {
  wallet.enabled = false;
  wallet.fillable = 5n;
  cleanup();
  vi.useRealTimers();
  Object.assign(market, {
    symbol: "PAX",
    mark_price: 3,
    index_price: 3,
    price_updated_at: Date.now(),
  });
  book.asks = book.bids = 0;
  localStorage.clear();
  vi.clearAllMocks();
});

it("ignores other tabs and sends this tab's slippage at press", async () => {
  let confirm!: () => void;
  show.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      confirm = resolve;
    }),
  );
  render(<Form />);
  fireEvent.click(screen.getByText("Size"));
  const input = screen.getByRole("textbox");
  const shown = () => screen.getByText(/%$/).textContent;
  fireEvent.change(input, { target: { value: "0.5" } });
  expect(shown()).toBe("0.5%");
  changeInOtherTab("3");
  expect(shown()).toBe("0.5%");

  fireEvent.click(screen.getByTestId("submit"));
  await waitFor(() => expect(show).toHaveBeenCalledOnce());
  const order = { slippage: 0.5 };
  expect(show.mock.calls[0]).toMatchObject(["orderConfirm", { order }]);

  fireEvent.change(input, { target: { value: "0.8" } });
  expect(shown()).toBe("0.8%");
  changeInOtherTab("2");
  expect(shown()).toBe("0.8%");
  expect(send).not.toHaveBeenCalled();
  await act(async () => confirm());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining(order),
    expect.anything(),
  );
});

const submitButton = () => screen.getByTestId("submit");
const press = async () =>
  act(async () => {
    fireEvent.click(submitButton());
  });
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const update = (order: Partial<PaxeerNetworkOrder>) =>
  act(() => useOrderStore.getState().actions.updateOrder(order));
const line = (amount = "2.6", direction = "above") =>
  `The price here is ${amount} percent ${direction} the market price`;

function draft(ask = 3.078, bid = 2.922, confirm = false) {
  vi.useFakeTimers();
  book.asks = ask;
  book.bids = bid;
  localStorage.setItem("paxeerNetwork_order_confirm", JSON.stringify(confirm));
  const view = render(<Form />);
  fireEvent.click(screen.getByText("Size"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "0.8" } });
  return (symbol?: string, position?: number) =>
    view.rerender(<Form symbol={symbol} position={position} />);
}

// Serialized executeNativeOrder arguments captured before the warning was added.
const originalOrder =
  '[{"order_price":"","order_quantity":"5","trigger_price":"","total":"15.000000","symbol":"PERP_PAX_USDC","side":"BUY","order_type":"MARKET","margin_mode":"CROSS","slippage":0.8,"leverage":2,"native_quote_id":"quote"},{}]';

it("matches the original market order bytes with no gap", async () => {
  draft(3);
  await press();
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.stringify(send.mock.calls[0])).toBe(originalOrder);
});

it.each([
  [OrderSide.BUY, "Buy", "above"],
  [OrderSide.SELL, "Sell", "below"],
] as const)(
  "requires deliberate consent for an adverse %s",
  async (side, action, direction) => {
    draft();
    update({ side });
    await press();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getAllByText(line("2.6", direction))).toBeTruthy();
    expect(submitButton().textContent).toBe(
      `${action} anyway, 2.6 percent ${direction} the market price`,
    );
    advance(599);
    await press();
    expect(send).not.toHaveBeenCalled();
    advance(1);
    await press();
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls[0])).toBe(
      originalOrder.replace("BUY", side),
    );
  },
);

it.each([
  [OrderSide.BUY, 2.922, 2.91, "below"],
  [OrderSide.SELL, 3.09, 3.078, "above"],
] as const)(
  "warns without blocking a better %s",
  async (side, ask, bid, direction) => {
    draft(ask, bid);
    update({ side });
    await press();
    expect(send).toHaveBeenCalledOnce();
    expect(screen.getAllByText(line("2.6", direction))).toBeTruthy();
  },
);

it("enters above 1.00, rounds 1.01 up, holds through 0.9 and clears below", () => {
  const refresh = draft(3.03);
  const change = (ask: number) => {
    book.asks = ask;
    refresh();
  };
  expect(screen.queryByText(/The price here/)).toBeNull();
  change(3.0303);
  expect(screen.getAllByText(line("1.1")).length).toBeGreaterThan(0);
  change(3.027);
  expect(screen.getAllByText(line("0.9"))).toBeTruthy();
  change(3.0269);
  expect(screen.queryByText(/The price here/)).toBeNull();
  change(3.03);
  expect(screen.queryByText(/The price here/)).toBeNull();
});

it("prefers the best price over the mark, otherwise uses the mark", async () => {
  market.mark_price = 3.12;
  const refresh = draft(2.922);
  expect(screen.getAllByText(line("2.6", "below"))).toBeTruthy();
  book.asks = 3.03;
  refresh();
  expect(screen.getAllByText(line("4.0"))).toBeTruthy();
  book.asks = 0;
  refresh();
  await press();
  expect(send).not.toHaveBeenCalled();
});

it.each(["size", "side", "market", "kind", "timeout", "growth"])(
  "forgets the first press after %s changes",
  async (what) => {
    const refresh = draft();
    await press();
    expect(submitButton().textContent).toContain("anyway");
    advance(800);
    switch (what) {
      case "size":
        update({ order_quantity: "6" });
        update({ order_quantity: "5" });
        break;
      case "side":
        update({ side: OrderSide.SELL });
        update({ side: OrderSide.BUY });
        break;
      case "market":
        refresh("PERP_BTC_USDC");
        refresh();
        fireEvent.click(screen.getByText("Size"));
        break;
      case "kind":
        update({ order_type: OrderType.LIMIT });
        update({ order_type: OrderType.MARKET });
        break;
      case "timeout":
        advance(14199);
        expect(submitButton().textContent).toContain("anyway");
        advance(1);
        break;
      case "growth":
        book.asks = 3.0927;
        refresh();
        expect(submitButton().textContent).toContain("anyway");
        book.asks = 3.093;
        refresh();
        break;
    }
    expect(submitButton().textContent).not.toContain("anyway");
    await press();
    expect(send).not.toHaveBeenCalled();
  },
);

it("uses the existing confirmation as the second press", async () => {
  let confirm!: () => void;
  show.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      confirm = resolve;
    }),
  );
  draft(undefined, undefined, true);
  await press();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(show).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  render(
    <OrderConfirmDialog
      {...show.mock.calls[0][1]}
      onConfirm={confirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getAllByRole("alert").map((node) => node.textContent)).toEqual([
    line(),
    line(),
  ]);
  await act(async () => {
    fireEvent.click(screen.getByText("common.confirm"));
  });
  expect(send).not.toHaveBeenCalled();
  advance(300);
  await act(async () => {
    fireEvent.click(screen.getByText("common.confirm"));
  });
  expect(send).toHaveBeenCalledOnce();
});

it.each([
  ["limit", { order_type: OrderType.LIMIT, order_price: "2.98" }],
  [
    "stop",
    {
      order_type: OrderType.STOP_LIMIT,
      order_price: "3.1",
      trigger_price: "3.1",
    },
  ],
  ["reduce only", { reduce_only: true }],
] as const)("keeps a %s order at one press", async (_, order) => {
  draft();
  update(order);
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it("only shows the gap on a limit without its own warning", () => {
  draft();
  update({ order_type: OrderType.LIMIT, order_price: "2.98" });
  expect(screen.getAllByText(line())).toBeTruthy();
  update({ order_price: "3.1" });
  expect(screen.queryByText(line())).toBeNull();
  expect(screen.getByText(/This limit order can fill/)).toBeTruthy();
});

it.each([undefined, 0, NaN, Infinity])(
  "ignores invalid index %s",
  async (index) => {
    market.index_price = index;
    draft();
    expect(screen.queryByText(/The price here/)).toBeNull();
    await press();
    expect(send).toHaveBeenCalledOnce();
  },
);

it("expires a silent index after 60 seconds", async () => {
  const refresh = draft();
  market.price_updated_at = Date.now() - 59000;
  refresh();
  expect(screen.getAllByText(line())).toBeTruthy();
  await press();
  advance(1000);
  expect(screen.getByRole("alert")).toBeTruthy();
  advance(1);
  expect(screen.queryByText(/The price here/)).toBeNull();
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it("drops the previous market's index immediately", () => {
  const refresh = draft();
  expect(screen.getAllByText(line())).toBeTruthy();
  refresh("PERP_BTC_USDC");
  expect(screen.queryByText(/The price here/)).toBeNull();
});

it.each([
  [3.06, "above"],
  [2.94, "below"],
] as const)("renews the alert when switching to sell %s", (bid, direction) => {
  draft(3.057, bid);
  const first = screen.getByRole("alert");
  expect(first.textContent).toBe(line("1.9"));
  update({ side: OrderSide.SELL });
  const next = screen.getByRole("alert");
  expect(next.textContent).toBe(line("2.0", direction));
  expect(next).not.toBe(first);
});

it("renews the alert when direction changes on the same side", () => {
  const refresh = draft();
  const first = screen.getByRole("alert");
  book.asks = 2.94;
  refresh();
  const next = screen.getByRole("alert");
  expect(next.textContent).toBe(line("2.0", "below"));
  expect(next).not.toBe(first);
  refresh();
  expect(screen.getByRole("alert")).toBe(next);
});

it("renews the confirmation alert for side and direction but not ticks", async () => {
  draft(3.078, 3.06, true);
  await press();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  const props = show.mock.calls[0][1];
  const dialog = (side: OrderSide) => (
    <OrderConfirmDialog {...props} order={{ ...props.order, side }} />
  );
  const view = render(dialog(OrderSide.BUY));
  const alert = () => screen.getAllByRole("alert")[1];
  expect(alert().textContent).toBe(line());
  view.rerender(dialog(OrderSide.SELL));
  expect(alert().textContent).toBe(line("2.0"));
  book.bids = 2.94;
  view.rerender(dialog(OrderSide.SELL));
  const last = alert();
  expect(last.textContent).toBe(line("2.0", "below"));
  book.bids = 2.91;
  view.rerender(dialog(OrderSide.SELL));
  expect(alert()).toBe(last);
  expect(last.textContent).toBe(line("2.0", "below"));
});

it("announces once while the visible price changes", () => {
  const refresh = draft();
  const announcement = screen.getByRole("alert");
  expect(announcement.textContent).toBe(line());
  book.asks = 3.12;
  refresh();
  expect(screen.getAllByText(line("4.0"))).toBeTruthy();
  expect(screen.getByRole("alert")).toBe(announcement);
  expect(announcement.textContent).toBe(line());
});

it.each([-5, -6])(
  "allows a plain market close of an opposite position of %s",
  async (position) => {
    const refresh = draft();
    refresh(undefined, position);
    await press();
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each([3, -4])(
  "requires consent when the order adds exposure from %s",
  async (position) => {
    const refresh = draft();
    refresh(undefined, position);
    await press();
    expect(send).not.toHaveBeenCalled();
  },
);

it("does not arm an already stale index", async () => {
  market.price_updated_at = Date.now() - 60_001;
  draft();
  expect(screen.queryByText(/The price here/)).toBeNull();
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it("tracks the real gap in the armed label below the reset threshold", async () => {
  const refresh = draft();
  await press();
  book.asks = 3.09;
  refresh();
  expect(submitButton().textContent).toBe(
    "Buy anyway, 3.0 percent above the market price",
  );
  advance(14999);
  await press();
  expect(send).toHaveBeenCalledOnce();
});

it("requires one explicit fixed limit agreement even with order confirmation off", async () => {
  wallet.enabled = true;
  localStorage.setItem("paxeerNetwork_order_confirm", "false");
  let accept!: (choice: boolean) => void;
  show.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      accept = resolve;
    }),
  );
  render(<Form />);
  fireEvent.click(screen.getByText("Size"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "0.5" } });
  await screen.findByText(/Estimated limit 3.015/);
  expect(screen.getByText(/Wallet to Exchange/).textContent).toContain(
    "7.634316 USDL. Order 7.50675 · reserve 0.127566. Wallet requests 2",
  );
  await press();
  await waitFor(() => expect(show).toHaveBeenCalledOnce());
  expect(send).not.toHaveBeenCalled();
  render(
    <OrderConfirmDialog
      {...show.mock.calls[0][1]}
      onConfirm={() => accept(true)}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText(/Fixed limit 3.015/).textContent).toMatch(
    /immediately.*stays open.*until you cancel/,
  );
  expect(screen.getAllByText(/The reserve is yours/)).toHaveLength(2);
  expect(screen.queryByText("orderEntry.disableOrderConfirm")).toBeNull();
  await act(async () =>
    fireEvent.click(screen.getByText("Agree & place limit")),
  );
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0].native_agreement).toMatchObject({
    amount: "7634316",
    price: "3015000000000000000",
    approval: true,
  });
});
it("offers the available quantity without submitting a smaller order", async () => {
  wallet.enabled = true;
  wallet.fillable = 2n;
  render(<Form />);
  fireEvent.click(screen.getByText("Size"));
  const offer = await screen.findByText(/Only 2 PAX available/);
  await press();
  expect(send).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
  fireEvent.click(offer);
  expect(String(useOrderStore.getState().entry.order_quantity)).toBe("2");
  expect(send).not.toHaveBeenCalled();
});
