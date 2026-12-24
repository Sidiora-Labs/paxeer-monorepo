import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { PositionType } from "@paxeer-network/types";
import { useTaskProfitAndStopLossInternal } from "./useTPSL";

const mockSetPositionTpSl = jest.fn();
const mockGetPositionDetails = jest.fn();

jest.mock("../../subAccount", () => ({
  useSubAccountMutation: () => [jest.fn(), { isMutating: false }],
}));
jest.mock("../../useMutation", () => ({
  useMutation: () => [jest.fn(), { isMutating: false }],
}));
jest.mock("../useMarkPrice", () => ({
  useMarkPrice: () => ({ data: 3 }),
}));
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
  () => ({
    refreshPositions: jest.fn(),
  }),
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

describe("native TP/SL submission", () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSetPositionTpSl.mockResolvedValue({ transactionHash: "0xreceipt" });
    mockGetPositionDetails.mockResolvedValue({
      isLong: true,
      takeProfitPrice: 3100000000000000000n,
      stopLossPrice: 2800000000000000000n,
    });
    act(() => {
      renderer = create(<Probe position={position} />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it("sends one native call with the id and both 18-decimal prices", async () => {
    await act(async () => {
      await latest[1].setValue("tp_trigger_price", "3.1");
      await latest[1].setValue("sl_trigger_price", "2.8");
      await latest[1].submit();
    });

    expect(mockSetPositionTpSl).toHaveBeenCalledTimes(1);
    expect(mockSetPositionTpSl).toHaveBeenCalledWith({
      positionId: 59n,
      isLong: true,
      takeProfitPrice: 3100000000000000000n,
      stopLossPrice: 2800000000000000000n,
    });
  });

  it("reads the unchanged chain side immediately before sending", async () => {
    mockGetPositionDetails.mockResolvedValueOnce({
      isLong: true,
      takeProfitPrice: 3000000000000000000n,
      stopLossPrice: 2700000000000000000n,
    });
    await act(async () => {
      await latest[1].setValue("tp_trigger_price", "3.2");
      await latest[1].submit();
    });

    expect(mockSetPositionTpSl).toHaveBeenCalledWith({
      positionId: 59n,
      isLong: true,
      takeProfitPrice: 3200000000000000000n,
      stopLossPrice: 2700000000000000000n,
    });
  });

  it("clears an emptied side and refuses a wrong-side price", async () => {
    await act(async () => {
      await latest[1].setValue("sl_trigger_price", "");
      await latest[1].setValue("tp_trigger_price", "2.9");
      await expect(latest[1].submit()).rejects.toThrow(
        "Take profit must be above the current mark price 3",
      );
    });
    expect(mockSetPositionTpSl).not.toHaveBeenCalled();
  });

  it("refuses a native-shaped position without an id", async () => {
    act(() => {
      renderer.unmount();
      renderer = create(
        <Probe position={{ ...position, positionId: undefined }} />,
      );
    });
    await expect(latest![1].submit()).rejects.toThrow(
      "Position ID is required to set native TP/SL",
    );
  });
});
