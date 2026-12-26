/** @jest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { TabType } from "@paxeer-network/ui-orders";
import { DataListTabType, useDataListScript } from "./dataList.script";

const mockModalConfirm = jest.fn();
const mockToastSuccess = jest.fn();
const mockToastError = jest.fn();
const mockCancelPending = jest.fn();
const mockCancelTpSl = jest.fn();
const mockRefresh = jest.fn();
const mockStorage = { showAllSymbol: false };

jest.mock("@paxeer-network/paxeer-backend/core/errors/classify", () => ({
  errorMessageForDisplay: (error: Error) => error.message,
}));
jest.mock("@paxeer-network/hooks", () => ({
  useOrderStream: () => [
    [],
    {
      cancelAllPendingOrders: (symbol?: string) => mockCancelPending(symbol),
      cancelAllTPSLOrders: (symbol?: string) => mockCancelTpSl(symbol),
      refresh: () => mockRefresh(),
    },
  ],
}));
jest.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      `${key}:${values?.count ?? ""}`,
  }),
}));
jest.mock("@paxeer-network/ui", () => ({
  modal: { confirm: (options: unknown) => mockModalConfirm(options) },
  Text: () => null,
  toast: {
    success: (message: string) => mockToastSuccess(message),
    error: (message: string) => mockToastError(message),
  },
  cue: () => undefined,
}));
jest.mock("@paxeer-network/ui-orders", () => ({
  TabType: { pending: "Pending", tp_sl: "TP/SL" },
}));
jest.mock("@paxeer-network/utils", () => ({ formatSymbol: () => "ETH" }));
jest.mock("../../../hooks", () => ({
  usePendingOrderCount: () => ({ pendingOrderCount: 2, tpSlOrderCount: 1 }),
  usePositionsCount: () => ({ positionCount: 0 }),
  useTradingLocalStorage: () => mockStorage,
}));
jest.mock("../../../provider/tradingPageContext", () => ({
  useTradingPageContext: () => ({ onSymbolChange: () => undefined }),
}));

function openDialog(tab: DataListTabType, type: TabType) {
  const { result } = renderHook(() =>
    useDataListScript({ symbol: "PERP_ETH_USDC" }),
  );
  act(() => result.current.setTab(tab));
  act(() => result.current.onCloseAll(type));
  const dialog = mockModalConfirm.mock.calls[0][0];
  return { onOk: dialog.onOk, question: dialog.content.props.children };
}

describe("cancel all on the phone", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStorage.showAllSymbol = false;
    mockCancelPending.mockResolvedValue([]);
    mockCancelTpSl.mockResolvedValue([]);
  });

  it("names the pending orders before and after", async () => {
    const dialog = openDialog(DataListTabType.pending, TabType.pending);
    expect(dialog.question).toContain("orders.cancelAll.confirmation:2");
    expect(mockCancelPending).not.toHaveBeenCalled();
    expect(mockToastSuccess).not.toHaveBeenCalled();

    await act(() => dialog.onOk());
    expect(mockCancelPending).toHaveBeenCalledWith("PERP_ETH_USDC");
    expect(mockCancelTpSl).not.toHaveBeenCalled();
    expect(mockToastSuccess.mock.calls).toEqual([
      ["orders.cancelAll.success:2"],
    ]);
  });

  it("counts and cancels the TP/SL orders of all markets on their tab", async () => {
    mockStorage.showAllSymbol = true;
    const dialog = openDialog(DataListTabType.tp_sl, TabType.tp_sl);
    expect(dialog.question).toContain("orders.cancelAll.confirmation:1");

    await act(() => dialog.onOk());
    expect(mockCancelTpSl).toHaveBeenCalledWith(undefined);
    expect(mockCancelPending).not.toHaveBeenCalled();
    expect(mockToastSuccess.mock.calls).toEqual([
      ["orders.cancelAll.success:1"],
    ]);
  });

  it("shows the refusal once and claims no success when one cancel fails", async () => {
    mockCancelPending.mockRejectedValue(new Error("one order still stands"));
    const dialog = openDialog(DataListTabType.pending, TabType.pending);

    await act(() => dialog.onOk());
    expect(mockToastError.mock.calls).toEqual([["one order still stands"]]);
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });
});
