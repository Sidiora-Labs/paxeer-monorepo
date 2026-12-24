import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { PositionType } from "@paxeer-network/types";
import {
  useTaskProfitAndStopLossInternal,
  validateNativeTpSl,
} from "./useTPSL";

const mockSetPositionTpSl = jest.fn();
const mockGetPositionDetails = jest.fn();
const mockApiOrder = jest.fn();

jest.mock("../../subAccount", () => ({
  useSubAccountMutation: () => [mockApiOrder, { isMutating: false }],
}));
jest.mock("../../useMutation", () => ({
  useMutation: () => [jest.fn(), { isMutating: false }],
}));
jest.mock("../useMarkPrice", () => ({ useMarkPrice: () => ({ data: 3 }) }));
jest.mock("../useSymbolsInfo", () => ({
  useSymbolsInfo: () => ({ PERP_ETH_USDC: jest.fn() }),
}));
jest.mock("../../paxeerNetworkContext", () => ({
  usePaxeerNetworkContext: () => ({ orderMetadata: {} }),
}));
jest.mock("@paxeer-network/paxeer-backend/hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({ setPositionTpSl: mockSetPositionTpSl }),
}));
jest.mock("@paxeer-network/paxeer-backend/hooks/perps/usePosition", () => ({
  usePosition: () => ({ getPositionDetails: mockGetPositionDetails }),
}));
jest.mock(
  "@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats",
  () => ({ refreshPositions: jest.fn() }),
);

let latest: ReturnType<typeof useTaskProfitAndStopLossInternal>;
const Probe = ({ position }: { position: any }) => {
  latest = useTaskProfitAndStopLossInternal(position, {
    positionType: PositionType.FULL,
  });
  return null;
};

const position = {
  positionId: "59",
  symbol: "PERP_ETH_USDC",
  position_qty: 5,
  average_open_price: 2.95458,
  mark_price: 3,
  full_tp_sl: { tp_trigger_price: 3.1, sl_trigger_price: 2.8 },
};
const chainDetails = {
  isLong: true,
  takeProfitPrice: 3100000000000000000n,
  stopLossPrice: 2800000000000000000n,
};

describe("native TP/SL submission", () => {
  let renderer: ReactTestRenderer;

  const render = (nextPosition = position) => {
    act(() => {
      renderer = create(<Probe position={nextPosition} />);
    });
  };
  const submit = async (values: Record<string, string>) => {
    await act(async () => {
      for (const [key, value] of Object.entries(values)) {
        await latest[1].setValue(key, value);
      }
      await latest[1].submit();
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSetPositionTpSl.mockResolvedValue({ transactionHash: "0xreceipt" });
    mockGetPositionDetails.mockResolvedValue(chainDetails);
    render();
  });
  afterEach(() => act(() => renderer.unmount()));

  it("sets both prices with one native call and no algo-order request", async () => {
    await submit({ tp_trigger_price: "3.1", sl_trigger_price: "2.8" });
    expect(mockSetPositionTpSl).toHaveBeenCalledTimes(1);
    expect(mockSetPositionTpSl).toHaveBeenCalledWith({
      positionId: 59n,
      isLong: true,
      takeProfitPrice: 3100000000000000000n,
      stopLossPrice: 2800000000000000000n,
    });
    expect(mockApiOrder).not.toHaveBeenCalled();
  });

  it("changes one side while preserving the untouched chain side", async () => {
    mockGetPositionDetails.mockResolvedValueOnce({
      ...chainDetails,
      takeProfitPrice: 3000000000000000000n,
      stopLossPrice: 2700000000000000000n,
    });
    await submit({ tp_trigger_price: "3.2" });
    expect(mockSetPositionTpSl).toHaveBeenCalledWith({
      positionId: 59n,
      isLong: true,
      takeProfitPrice: 3200000000000000000n,
      stopLossPrice: 2700000000000000000n,
    });
  });

  it("clears one side and removes the last side", async () => {
    await submit({ sl_trigger_price: "" });
    expect(mockSetPositionTpSl).toHaveBeenCalledWith(
      expect.objectContaining({
        takeProfitPrice: 3100000000000000000n,
        stopLossPrice: 0n,
      }),
    );
    mockSetPositionTpSl.mockClear();
    mockGetPositionDetails.mockResolvedValue({
      ...chainDetails,
      takeProfitPrice: 0n,
      stopLossPrice: 0n,
    });
    await submit({ tp_trigger_price: "", sl_trigger_price: "" });
    expect(mockSetPositionTpSl).toHaveBeenCalledTimes(1);
    expect(mockSetPositionTpSl).toHaveBeenCalledWith(
      expect.objectContaining({ takeProfitPrice: 0n, stopLossPrice: 0n }),
    );
  });

  it("keeps separate native positions in the same market", async () => {
    act(() => {
      renderer.unmount();
      render({ ...position, positionId: "60" });
    });
    await submit({ tp_trigger_price: "3.2" });
    expect(mockSetPositionTpSl).toHaveBeenCalledWith(
      expect.objectContaining({ positionId: 60n }),
    );
  });

  it("refuses wrong-side prices for long and short positions", async () => {
    await act(async () => {
      await latest[1].setValue("sl_trigger_price", "3.1");
      await expect(latest[1].submit()).rejects.toThrow(
        "Stop loss must be below the current mark price 3.",
      );
    });
    expect(mockSetPositionTpSl).not.toHaveBeenCalled();
    act(() => {
      renderer.unmount();
      render({ ...position, position_qty: -5 });
    });
    mockGetPositionDetails.mockResolvedValue({
      ...chainDetails,
      isLong: false,
    });
    await act(async () => {
      await latest[1].setValue("tp_trigger_price", "3.1");
      await expect(latest[1].submit()).rejects.toThrow(
        "Take profit must be below the current mark price 3.",
      );
    });
    expect(mockSetPositionTpSl).not.toHaveBeenCalled();
  });

  it("keeps wallet and chain refusals as failures", async () => {
    mockSetPositionTpSl.mockRejectedValueOnce(
      new Error("User rejected the request"),
    );
    await expect(submit({ tp_trigger_price: "3.2" })).rejects.toThrow(
      "User rejected the request",
    );
    mockSetPositionTpSl.mockRejectedValueOnce(new Error("execution reverted"));
    await expect(submit({ tp_trigger_price: "3.2" })).rejects.toThrow(
      "execution reverted",
    );
  });

  it("requires an id for a native-shaped row", async () => {
    act(() => {
      renderer.unmount();
      render({ ...position, positionId: undefined });
    });
    await expect(latest[1].submit()).rejects.toThrow(
      "Position ID is required to set native TP/SL",
    );
  });

  it("does not fail after a receipt when the follow-up read fails or lags", async () => {
    mockGetPositionDetails
      .mockResolvedValueOnce(chainDetails)
      .mockRejectedValueOnce(new Error("read unavailable"));
    await expect(submit({ tp_trigger_price: "3.2" })).resolves.toBeUndefined();
    expect(latest[0].tp_trigger_price).toBe("3.2");
    mockSetPositionTpSl.mockClear();
    mockGetPositionDetails
      .mockResolvedValueOnce(chainDetails)
      .mockResolvedValueOnce(chainDetails);
    await expect(submit({ tp_trigger_price: "3.3" })).resolves.toBeUndefined();
    expect(latest[0].tp_trigger_price).toBe("3.3");
  });

  it("sends a touched side equal to the lagging list value", async () => {
    mockGetPositionDetails.mockResolvedValueOnce({
      ...chainDetails,
      takeProfitPrice: 3000000000000000000n,
    });
    await submit({ tp_trigger_price: "3.1" });
    expect(mockSetPositionTpSl).toHaveBeenCalledWith(
      expect.objectContaining({ takeProfitPrice: 3100000000000000000n }),
    );
  });

  it("names direction and mark price in native validation", () => {
    expect(() => validateNativeTpSl(true, 100, 0, 101)).toThrow(
      "Stop loss must be below the current mark price 100.",
    );
    expect(() => validateNativeTpSl(false, 100, 101, 0)).toThrow(
      "Take profit must be below the current mark price 100.",
    );
  });

  it.each([
    [2, 123.456789, 120, "123.45"],
    [5, 3.0729343637236224, 3, "3.07293"],
  ])(
    "formats the mark with %i market decimals",
    (quoteDp, mark, tp, expected) => {
      expect(() => validateNativeTpSl(true, mark, tp, 0, quoteDp)).toThrow(
        `Take profit must be above the current mark price ${expected}.`,
      );
    },
  );

  it("keeps the full comparison when the displayed mark would equal the input", () => {
    expect(() =>
      validateNativeTpSl(true, 3.0729343637236224, 3.07293, 0, 5),
    ).toThrow("Take profit must be above the current mark price 3.072934.");
  });

  it("formats stop-loss errors with the same precision rule", () => {
    expect(() => validateNativeTpSl(true, 123.456789, 0, 124, 5)).toThrow(
      "Stop loss must be below the current mark price 123.45678.",
    );
  });
});
