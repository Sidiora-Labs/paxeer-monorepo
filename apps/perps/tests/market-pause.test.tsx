// @vitest-environment jsdom
import React from "react";
import { OrderEntry } from "../packages/ui-order-entry/src/orderEntry.ui";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMarketsSnapshot } from "../packages/paxeer-backend/src/hooks/perps/useMarketsStream";
import { readAuthenticatedFeedMarkets } from "../packages/paxeer-backend/src/nativeFeedMarkets";
import { SymbolInfoBar } from "../packages/markets/src/components/symbolInfoBar/symbolInfoBar.ui";
import { OrderEntrySubmitSectionInjectabled as Submit } from "../packages/ui-order-entry/src/components/orderEntry.injectabled";
import { MarketCloseConfirm } from "../packages/ui-positions/src/components/positions/closePosition/components/confirmDialog";
import {
  CloseType,
  useCloseAllPositionsScript,
} from "../packages/ui-positions/src/components/closeAllPositions/closeAllPositions.script";
import { DesktopOrderList } from "../packages/ui-orders/src/components/orderList/orderList.ui";
import { CancelButton } from "../packages/ui-orders/src/components/orderList/desktop/cancelBtn";
import { useOrderListScript } from "../packages/ui-orders/src/components/orderList/orderList.script";
import { PositionCell } from "../packages/ui-positions/src/components/positions/mobile/positionCell/positionCell.ui";
import { getLastColumn } from "../packages/markets/src/components/shared/column";
import { useClosePositionScript } from "../packages/ui-positions/src/components/positions/closePosition/closePosition.script";
import { submitNativeOrder } from "../packages/paxeer-backend/src/nativeTrading";
import { useNativeOrderEntry } from "../packages/hooks/src/native/useNativeOrderEntry";

const h = vi.hoisted(() => ({
  symbol: "PERP_QUILL_USDC",
  rows: [
    { symbol: "PERP_QUILL_USDC", position_qty: 5 },
    { symbol: "PERP_REED_USDC", position_qty: -2 },
  ],
  orders: [11, 12].map((order_id) => ({
    symbol: "PERP_QUILL_USDC",
    order_id,
    type: "LIMIT",
    side: "SELL",
  })),
  send: vi.fn(async () => ({ blockNumber: 2n, logs: [] })),
  batch: vi.fn(async () => ({})),
  toast: vi.fn(),
  address: "0x0000000000000000000000000000000000000001",
}));
vi.mock("@paxeer-network/i18n", async () => {
  const { en } = await import("../packages/i18n/src/locale/en");
  return {
    i18n: { t: (key: string) => key },
    useTranslation: () => ({
      t: (key: keyof typeof en, values: any) =>
        (en[key] ?? key).replace(/{{(\w+)}}/g, (_, k) => values?.[k]),
    }),
  };
});
vi.mock("@paxeer-network/ui", () => {
  const wrap = ({ children, className }: any) => (
    <div className={className}>{children}</div>
  );
  const button = ({ children, disabled, onClick }: any) => (
    <button disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
  return {
    usePagination: () => ({
      setPage: vi.fn(),
      page: 1,
      pageSize: 50,
      parsePagination: () => null,
    }),
    modal: {
      confirm: ({ onOk }: any) => onOk(),
      show: vi.fn(async () => true),
    },
    Box: wrap,
    SimpleSheet: () => null,
    Switch: ({ checked, onCheckedChange }: any) => (
      <input
        aria-label="Reduce only"
        type="checkbox"
        checked={checked}
        onChange={(e) => onCheckedChange(e.target.checked)}
      />
    ),
    Grid: wrap,
    Divider: () => null,
    CloseIcon: () => null,
    TableFeatures: {},
    Button: button,
    ThrottledButton: button,
    Text: Object.assign(wrap, { numeral: wrap }),
    Flex: wrap,
    Badge: wrap,
    TokenIcon: () => null,
    DataFilter: ({ trailing }: any) => trailing,
    cn: () => "",
    useSubmissionWaiting: () => ({}),
    useScreen: () => ({}),
    injectable: (component: any) => component,
    cue: vi.fn(),
    toast: {
      success: h.toast,
      error: h.toast,
      info: h.toast,
      warning: h.toast,
    },
  };
});
vi.mock("../packages/hooks/src/provider/dataCenter/dataCenterContext", () => ({
  useDataCenterContext: () => ({}),
}));
vi.mock("../packages/hooks/src/paxeer-network/useMarkPricesStream", () => ({
  useMarkPricesStream: () => ({}),
}));
vi.mock("../packages/hooks/src/paxeer-network/useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({}),
}));
vi.mock("../packages/hooks/src/usePrivateInfiniteQuery", () => ({
  usePrivateInfiniteQuery: (key: any) => ({
    data: [{ rows: key?.(0, null)?.includes("/algo/") ? [] : h.orders }],
    mutate: async () => {},
  }),
}));
vi.mock("../packages/app/src/index", () => ({
  useDataTap: (data: any) => data,
  useOrderEntryFormErrorMsg: () => ({ getErrorMsg: () => null }),
}));
vi.mock(
  "../packages/ui-orders/src/components/orderList/useFormatOrderHistory",
  () => ({ useFormatOrderHistory: (data: any) => data }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/mobile/positionCell/items",
  () =>
    Object.fromEntries(
      [
        "UnrealPnL",
        "SymbolToken",
        "Qty",
        "Margin",
        "Notional",
        "AvgOpen",
        "MarkPrice",
        "LiqPrice",
        "TPSLPrice",
        "FundingFee",
      ].map((name) => [name, () => null]),
    ),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/closePosition",
  () => ({ ClosePositionWidget: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/reversePotisionButton",
  () => ({}),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/mobile/tpSLBtn",
  () => ({}),
);
vi.mock("../packages/ui-positions/src/provider/symbolContext", () => ({
  useSymbolContext: () => ({ base: "QUILL", base_dp: 2 }),
}));
vi.mock(
  "../packages/ui-positions/src/components/positions/positionsRowContext",
  () => ({
    usePositionsRowContext: () => ({
      position: h.rows[0],
      quantity: "5",
      onSubmit: h.batch,
      type: "MARKET",
    }),
  }),
);
vi.mock("../packages/markets/src/components/favoritesDropdownMenu", () => ({}));
vi.mock("@paxeer-network/hooks", async () => ({
  useOrderStream: (
    await import("../packages/hooks/src/paxeer-network/useOrderStream/useOrderStream")
  ).useOrderStream,
  useLocalStorage: (_: string, value: any) => [value, vi.fn()],
  usePaxeerNetworkContext: () => ({}),
  useEventEmitter: () => ({ emit: vi.fn() }),
  utils: { formatNumber: String },
  ERROR_MSG_CODES: { SL_PRICE_ERROR: "sl" },
  SLIPPAGE_STORAGE_KEY: "slippage",
  DEFAULT_SLIPPAGE_PERCENT: 1,
  USDCBorrowLimitExceededError: class extends Error {},
  useMemoizedFn: (fn: any) => fn,
  useSymbolsInfo: () => ({}),
  useTrack: () => ({ tracking: vi.fn() }),
  usePositionStream: () => [{ rows: h.rows }],
  useSubAccountMutation: () => [h.batch, {}],
}));
vi.mock("../packages/ui-connector/src/index", () => ({
  AuthGuardDataTable: ({ dataSource }: any) => (
    <CancelButton order={dataSource[0]} />
  ),
}));
vi.mock("../packages/ui-orders/src/components/orders.widget", () => ({
  TabType: { pending: "pending", tp_sl: "tp_sl" },
}));
vi.mock(
  "../packages/ui-orders/src/components/orderList/desktop/useColumn",
  () => ({ useOrderColumn: () => [] }),
);
vi.mock("../packages/ui-orders/src/components/orderList/mobile", () => ({}));
vi.mock(
  "../packages/ui-orders/src/components/provider/symbolProvider",
  () => ({}),
);
vi.mock("../packages/ui-order-entry/src/components/assetInfo", () => ({
  AssetInfo: () => null,
}));
vi.mock(
  "../packages/ui-order-entry/src/components/orderTypeSelect",
  () => ({}),
);
vi.mock("../packages/ui-order-entry/src/components/available", () => ({
  Available: () => null,
}));
vi.mock("../packages/ui-tpsl/src/index", () => ({}));
vi.mock("../packages/ui-order-entry/src/components/dialog/confirm.ui", () => ({
  orderConfirmDialogId: "confirm",
}));
vi.mock(
  "../packages/ui-order-entry/src/components/dialog/limitPriceWarning",
  () => ({ getLimitPriceWarning: () => null }),
);
vi.mock(
  "../packages/ui-order-entry/src/components/dialog/permissionlessMarketNotice.ui",
  () => ({}),
);
vi.mock(
  "../packages/ui-order-entry/src/components/dialog/scaledOrderConfirm",
  () => ({}),
);
vi.mock(
  "../packages/ui-order-entry/src/components/additional/additionalConfigButton",
  () => ({}),
);
vi.mock(
  "../packages/ui-order-entry/src/components/additional/additionalInfo",
  () => ({ AdditionalInfo: () => null }),
);
vi.mock(
  "../packages/ui-order-entry/src/components/additional/pinButton",
  () => ({ PinButton: () => null }),
);
vi.mock(
  "../packages/ui-order-entry/src/components/advancedTPSLResult",
  () => ({}),
);
vi.mock("../packages/ui-order-entry/src/components/tpsl", () => ({}));
vi.mock("../packages/ui-order-entry/src/components/header", () => ({
  OrderEntryHeader: () => null,
}));
vi.mock("../packages/ui-order-entry/src/components/orderEntryProvider", () => ({
  OrderEntryProvider: ({ children }: any) => children,
}));
vi.mock("../packages/ui-order-entry/src/components/orderInput", () => ({
  OrderInput: () => null,
}));
vi.mock("../packages/ui-order-entry/src/components/quantitySlider", () => ({
  QuantitySlider: () => null,
}));
vi.mock("../packages/markets/src/icons", () => ({
  TriangleDownIcon: () => null,
}));
vi.mock("../packages/markets/src/components/symbolBadge", () => ({
  SymbolBadge: () => null,
}));
vi.mock("../packages/markets/src/components/symbolDisplay", () => ({
  SymbolDisplay: ({ children }: any) => children,
}));
vi.mock(
  "../packages/markets/src/components/symbolInfoBarFull/rwaTooltip",
  () => ({ RwaTooltip: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/symbolBadge",
  () => ({}),
);
vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({
  getConnectedAddress: () => h.address,
}));
vi.mock(
  "../packages/paxeer-backend/src/core/perps/config",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    PERPS_MARKETS: [{ marketId: 7, symbol: "QUILL", maxLeverage: 10 }],
  }),
);
vi.mock("../packages/paxeer-backend/src/runtime", () => ({
  subscribeNativeSnapshot: () => () => {},
  getNativeSnapshot: () => snapshot,
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useVault", () => ({}));
vi.mock(
  "../packages/paxeer-backend/src/hooks/spot/useSpotApprovals",
  () => ({}),
);
vi.mock("../packages/paxeer-backend/src/hooks/perps/useQuoter", () => ({
  useQuoter: () => ({}),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useSubgraph", () => ({
  subgraphQuery: async () => ({ orders: [] }),
  ORDERS_QUERY: "",
}));
vi.mock("../packages/paxeer-backend/src/core/perps/chainLists", () => ({
  readChainOpenOrders: async () => h.orders,
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useContract", () => ({
  actionReadContract: async () => snapshot.positions[0],
  readContract: async (call: any) =>
    call.functionName === "getPositionDetails"
      ? snapshot.positions[0]
      : { lotSize: 10n ** 15n },
  getPendingTransactions: () => [],
  writeContract: h.send,
  waitForTx: async (result: any) => result,
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useAccount", () => ({}));
const snapshot = {
  address: h.address,
  chainId: 125,
  freeCollateral: 0,
  walletBalances: { USDC: "0" },
  markets: [],
  marketCatalog: [],
  leverage: {},
  positions: [
    {
      marketId: 7n,
      isLong: true,
      positionId: 8n,
      sizeBase: 5n * 10n ** 18n,
      sizeUsdAtMark: 50n * 10n ** 18n,
      leverage: 3n * 10n ** 18n,
    },
  ],
};
let socket: Socket;
class Socket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  constructor() {
    super();
    socket = this;
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
  send() {}
}
const stale = {
  price_stale: true,
  price_time: Date.parse("2025-04-05T12:34:00Z"),
  price_max_age_ms: 23000,
};
function frame(fields: object) {
  act(() => {
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          topic: "markets@all",
          data: [
            {
              symbol: "QUILL",
              perp_mark_price: 23,
              last_updated: Date.now(),
              ...fields,
            },
          ],
        }),
      }),
    );
  });
}
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
async function pause(fields: object = stale) {
  frame(fields);
  await advance(2000);
  frame(fields);
}
let now = Date.parse("2025-04-06T10:00:00Z");
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime((now += 120000));
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", async () => Response.json({ markets: [] }));
  renderHook(() => useMarketsSnapshot());
  frame({ price_stale: false });
});
afterEach(async () => {
  cleanup();
  await advance(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const risk =
  "Stop loss, take profit and liquidation do not run while this market is paused.";
const resume =
  "Trading resumes by itself when a fresh price arrives. Open orders stay and can fill at once at that price; cancel any you do not want.";
function view(
  orderType = "LIMIT",
  reduceOnly = false,
  currentPosition = 0,
  side = "SELL",
) {
  return (
    <>
      <SymbolInfoBar
        {...({ symbol: h.symbol, data: { mark_price: 23 } } as any)}
      />
      <Submit
        {...({
          assetInfo: { symbol: h.symbol, orderType },
          buttonLabel: "Submit",
          canTrade: true,
          side,
          currentPosition,
          reduceOnly,
          onSubmit: vi.fn(),
        } as any)}
      />
    </>
  );
}
const button = () =>
  screen.getByRole("button", { name: "Submit" }) as HTMLButtonElement;
it("pads the phone pause notice and restores the original price block", async () => {
  const props = { symbol: h.symbol, data: { mark_price: 23, change: 0.05 } };
  const { container } = render(<SymbolInfoBar {...props as any} />);
  const bar = container.firstElementChild!;
  const healthy = bar.innerHTML;
  const price = bar.lastElementChild!;
  expect(price.className).toBe("oui-h-14 oui-px-4");
  expect(Array.from(price.children, child => child.textContent)).toEqual(["23", "0.05"]);

  await pause();
  const notice = screen.getByRole("status");
  expect(notice.parentElement).toBe(bar);
  expect(notice.classList.contains("oui-px-4")).toBe(true);
  expect(notice.classList.contains("oui-py-1")).toBe(true);

  frame({ price_stale: false });
  expect(bar.innerHTML).toBe(healthy);
});

it("keeps legacy and unknown replies unchanged and retains a confirmed pause through uncertainty", async () => {
  const page = render(view());
  const before = page.container.innerHTML;
  await pause({});
  await pause({ price_time: null, price_stale: null, price_max_age_ms: null });
  frame(stale);
  frame(stale);
  await advance(2100);
  expect(page.container.innerHTML).toBe(before);
  frame({ price_stale: false });
  frame(stale);
  expect(button().disabled).toBe(false);
  await advance(2000);
  frame(stale);
  expect(button().disabled).toBe(true);
  expect(page.container.textContent).toContain(
    "Paused since 2025-04-05 12:34:23 UTC, no fresh price",
  );
  expect(page.container.textContent).toContain(resume);
  expect(page.container.textContent).not.toContain(risk);
  expect(screen.queryByText("23")).toBeNull();
  frame({ price_stale: null });
  frame({});
  act(() => socket.close());
  expect(button().disabled).toBe(true);
});
it("restores the form on a fresh frame and omits unavailable start times", async () => {
  const page = render(view());
  await pause({ price_stale: true });
  expect(page.container.textContent).toContain("Paused, no fresh price");
  frame({ price_stale: false });
  expect(page.container.textContent).not.toContain("Paused");
  expect(button().disabled).toBe(false);
});
it("reads ticker verdicts even for expired marks and never counts a cached read twice", async () => {
  const page = render(view());
  let price_stale = true;
  const fetch = vi.fn(async () =>
    Response.json({
      success: true,
      data: [
        {
          paxeerSymbol: "QUILL",
          symbol: h.symbol,
          updated_at: 0,
          mark_price: null,
          price_stale,
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const read = () =>
    act(async () => {
      await readAuthenticatedFeedMarkets();
    });
  await read();
  await read();
  await advance(16000);
  expect(button().disabled).toBe(false);
  await read();
  expect(button().disabled).toBe(true);
  price_stale = false;
  await advance(16000);
  await read();
  expect(button().disabled).toBe(false);
  expect(page.container.textContent).not.toContain(resume);
});
it("allows only a limit reducing an existing position on the opposite side", async () => {
  const page = render(view());
  await pause();
  for (const side of ["BUY", "SELL"]) {
    for (const kind of ["MARKET", "LIMIT", "STOP_LIMIT"]) {
      page.rerender(view(kind, false, 5, side));
      expect(button().disabled).toBe(true);
      expect(page.container.textContent).toContain(risk);
      expect(page.container.textContent).toMatch(/reduce-only limit/i);
      page.rerender(view(kind, true, 5, side));
      expect(button().disabled).toBe(!(side === "SELL" && kind === "LIMIT"));
    }
  }
  page.rerender(view("LIMIT", true, 0));
  expect(button().disabled).toBe(true);
  page.rerender(view("LIMIT", true, -5, "BUY"));
  expect(button().disabled).toBe(false);
});
it("disables an already open market close confirmation", async () => {
  const onConfirm = vi.fn();
  render(
    <MarketCloseConfirm base="QUILL" quantity="5" onConfirm={onConfirm} />,
  );
  await pause();
  const confirm = screen.getByRole("button", {
    name: /confirm/i,
  }) as HTMLButtonElement;
  fireEvent.click(confirm);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(confirm.disabled).toBe(true);
  frame({ price_stale: false });
  expect(confirm.disabled).toBe(false);
});
it("closes the other market and names the skipped one", async () => {
  const { result } = renderHook(() => useCloseAllPositionsScript());
  await pause();
  await act(async () => {
    await result.current.confirmAndCloseAll(CloseType.ALL);
  });
  expect(h.batch).toHaveBeenCalledWith({
    orders: [expect.objectContaining({ symbol: "PERP_REED_USDC" })],
  });
  expect(h.toast.mock.calls.flat().join(" ")).toContain("QUILL");
});
const limit = {
  symbol: h.symbol,
  side: "SELL",
  order_type: "LIMIT",
  reduce_only: true,
  order_quantity: "5",
  order_price: "10",
};
it("validates the limit in the form and reaches placeOrder with no collateral or live mark", async () => {
  await pause();
  function Form() {
    const [reduce, setReduce] = React.useState(false);
    const order = { ...limit, reduce_only: reduce };
    const entry = useNativeOrderEntry(order, 3, vi.fn());
    return (
      <OrderEntry
        {...({
          ...entry,
          symbol: h.symbol,
          side: limit.side,
          formattedOrder: order,
          currentPosition: 5,
          symbolInfo: {
            base: "QUILL",
            base_tick: 0.001,
            base_dp: 3,
            quote_dp: 2,
          },
          canTrade: true,
          metaState: {},
          currentFocusInput: { current: null },
          manualSetOrderValue: (field: string, value: boolean) => {
            if (field === "reduce_only") setReduce(value);
          },
          setOrderValues: vi.fn(),
        } as any)}
      />
    );
  }
  render(<Form />);
  const submit = screen.getByRole("button", {
    name: /Sell/,
  }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Reduce only/ }));
  expect(submit.disabled).toBe(false);
  await act(async () => {
    fireEvent.click(submit);
  });
  expect(h.send).toHaveBeenCalledTimes(1);
  expect(h.send).toHaveBeenCalledWith(
    expect.objectContaining({
      functionName: "placeOrder",
      args: expect.arrayContaining([
        expect.objectContaining({
          reduceOnly: true,
          collateralAmount: 0n,
          isLong: false,
        }),
      ]),
    }),
  );
});
it("refuses stale submissions even from callbacks captured earlier", async () => {
  await pause();
  for (const order_type of ["MARKET", "LIMIT", "STOP_LIMIT"]) {
    for (const side of ["BUY", "SELL"]) {
      await expect(
        submitNativeOrder({ ...limit, side, order_type, reduce_only: false }),
      ).rejects.toThrow(/no fresh price/i);
    }
  }
  await expect(
    submitNativeOrder({
      ...limit,
      order_type: "MARKET",
      native_close_all: true,
    }),
  ).rejects.toThrow(/no fresh price/i);
  expect(h.send).not.toHaveBeenCalled();
});
it("shows the open order warning and keeps cancel and cancel all connected to cancelOrder", async () => {
  await pause();
  function Orders() {
    const props = useOrderListScript({
      type: "pending",
      ordersStatus: "INCOMPLETE",
    } as any);
    return <DesktopOrderList {...props} />;
  }
  const page = render(<Orders />);
  expect(page.container.textContent).toContain(resume);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /cancel all/i }));
  });
  expect(
    h.send.mock.calls.map(([call]: any) => [call.functionName, ...call.args]),
  ).toEqual([
    ["cancelOrder", 11n],
    ["cancelOrder", 11n],
    ["cancelOrder", 12n],
  ]);
  frame({ price_stale: false });
  expect(page.container.textContent).not.toContain(resume);
});

it("marks position figures and blocks market close while leaving limit close available", async () => {
  const page = render(<PositionCell {...({ item: h.rows[0] } as any)} />);
  const market = renderHook(() =>
    useClosePositionScript({ type: "MARKET" as any }),
  );
  const limit = renderHook(() =>
    useClosePositionScript({ type: "LIMIT" as any }),
  );
  await pause();
  expect(page.container.textContent).toContain(risk);
  expect(page.container.textContent).toContain("last price");
  expect(market.result.current.disabled).toBe(true);
  await act(async () => {
    await market.result.current.onConfirm();
  });
  expect(h.batch).not.toHaveBeenCalled();
  expect(limit.result.current.disabled).toBe(false);
  frame({ price_stale: false });
  expect(market.result.current.disabled).toBe(false);
  expect(page.container.textContent).not.toContain(risk);
});
it("replaces the price in narrow lists and preserves other markets", async () => {
  const last = getLastColumn().render as any;
  const page = render(
    <>
      {last(23, h.rows[0])}
      {last(77, h.rows[1])}
    </>,
  );
  await pause();
  expect(page.container.textContent).toBe("Paused77");
  frame({ price_stale: false });
  expect(page.container.textContent).toBe("2377");
});
it("cannot confirm from one answer before disconnect and one after", async () => {
  const page = render(view());
  frame(stale);
  act(() => socket.close());
  await advance(2000);
  act(() => {
    socket.readyState = 1;
  });
  frame(stale);
  expect(button().disabled).toBe(false);
  await advance(2000);
  frame({ ...stale, price_time: Date.parse("2025-04-06T09:10:00Z") });
  expect(page.container.textContent).toContain("Paused since 09:10:23 UTC");
});

it("cannot reduce without an opposite position, even by bypassing the disabled control", async () => {
  await pause();
  await expect(submitNativeOrder({ ...limit, side: "BUY" })).rejects.toThrow(
    /no open position/i,
  );
  await expect(
    submitNativeOrder({ ...limit, order_quantity: "6" }),
  ).rejects.toThrow(/larger than this position/i);
  await expect(
    submitNativeOrder({ ...limit, order_type: "STOP_LIMIT" }),
  ).rejects.toThrow(/no fresh price/i);
  expect(h.send).not.toHaveBeenCalled();
});

it("excludes all paused positions from close all and restores them on a fresh reading", async () => {
  const { result } = renderHook(() => useCloseAllPositionsScript());
  const all = (price_stale: boolean) =>
    act(() =>
      socket.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            topic: "markets@all",
            data: ["QUILL", "REED"].map((symbol) => ({ symbol, price_stale })),
          }),
        }),
      ),
    );
  all(true);
  await advance(2000);
  all(true);
  expect(result.current.hasOpenPositions).toBe(false);
  await act(async () => {
    await result.current.confirmAndCloseAll(CloseType.ALL);
  });
  expect(h.batch).not.toHaveBeenCalled();
  all(false);
  expect(result.current.hasOpenPositions).toBe(true);
});
