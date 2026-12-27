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
import { OrderSide, OrderType } from "@paxeer-network/types";
import { useOrderEntry } from "../../hooks/src/next/useOrderEntry/useOrderEntry";
import { SLIPPAGE_STORAGE_KEY } from "../../hooks/src/slippage";
import { OrderEntry, type OrderEntryProps } from "./orderEntry.ui";
import type { OrderEntrySubmitSectionProps } from "./components/orderEntry.injectabled";

const { show, send } = vi.hoisted(() => ({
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
    markets: [{ symbol: "PAX", mark_price: 3 }],
    marketCatalog: [],
    positions: [],
    leverage: {},
    walletBalances: { USDC: "100000" },
    freeCollateral: 100000,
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
vi.mock("@paxeer-network/hooks", async () => ({
  ...(await import("../../hooks/src/next/useOrderEntry")),
  ...(await import("../../hooks/src/useLocalStorage")),
  ...(await import("../../hooks/src/shared/useMemoizedFn")),
  useBoolean: () => [false, {}],
  usePaxeerNetworkContext: () => ({}),
  useEventEmitter: () => ({ emit: vi.fn() }),
  utils: { formatNumber: String },
  ERROR_MSG_CODES: { SL_PRICE_ERROR: "sl" },
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@paxeer-network/react-app", () => ({
  useOrderEntryFormErrorMsg: () => ({}),
}));
vi.mock("@paxeer-network/ui", () => {
  const wrapper = ({ children }: React.PropsWithChildren) => children;
  return {
    Box: wrapper,
    Flex: wrapper,
    Text: Object.assign(wrapper, { numeral: wrapper }),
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
    }: OrderEntrySubmitSectionProps) => (
      <>
        <SlippageUI {...assetInfo} />
        <input onChange={(e) => assetInfo.setSlippage(e.target.value)} />
        <button onClick={onSubmit}>Submit</button>
      </>
    ),
  };
});
vi.mock("./components/slippage/components/slippageEditor", () => ({
  SlippageEditor: () => null,
}));
vi.mock("./components/dialog/confirm.ui", () => ({
  orderConfirmDialogId: "confirm",
}));
vi.mock("./components/dialog/limitPriceWarning", () => ({
  getLimitPriceWarning: () => null,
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
vi.mock("./utils", () => ({}));

function Form() {
  const symbol = "PERP_PAX_USDC";
  const entry = useOrderEntry(symbol, {
    initialOrder: { side: OrderSide.BUY, order_type: OrderType.MARKET },
  });
  const props = {
    ...entry,
    symbol,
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
  cleanup();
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

  fireEvent.click(screen.getByText("Submit"));
  await waitFor(() => expect(show).toHaveBeenCalledOnce());
  const order = { slippage: 0.5 };
  expect(show.mock.calls[0]).toMatchObject(["confirm", { order }]);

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
