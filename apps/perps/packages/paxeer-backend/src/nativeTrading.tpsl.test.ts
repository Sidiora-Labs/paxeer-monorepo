import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  setPositionTpSl: vi.fn(),
  cancelOrder: vi.fn(),
  getOrderDetails: vi.fn(),
  getUserPositionIds: vi.fn(),
  getPositionDetails: vi.fn(),
}));
const account = "0x0000000000000000000000000000000000000001" as const;

vi.mock("./core/network/abi/PerpsPrecompile", () => ({
  PerpsPrecompileABI: [],
  TimeInForce: { GTC: 0 },
}));
vi.mock("./core/perps/config", () => ({
  PERPS_MARKETS: [],
  COLLATERAL_TOKENS: { usdc: { decimals: 6 } },
}));
vi.mock("./core/network/precompiles", () => ({
  PRECOMPILES: { perps: "0x0000000000000000000000000000000000000015" },
}));
vi.mock("./core/chain", () => ({ paxeerChain: { id: 125 } }));
vi.mock("./core/viem/clients", () => ({
  getConnectedAddress: () => account,
}));
vi.mock("./hooks/perps/usePosition", () => ({
  usePosition: () => ({
    getUserPositionIds: state.getUserPositionIds,
    getPositionDetails: state.getPositionDetails,
  }),
}));
vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({
    getOrderDetails: state.getOrderDetails,
    setPositionTpSl: state.setPositionTpSl,
    cancelOrder: state.cancelOrder,
  }),
}));
vi.mock("./hooks/spot/useSpotApprovals", () => ({ ensureAllowance: vi.fn() }));
vi.mock("./hooks/perps/useQuoter", () => ({ useQuoter: () => ({}) }));
vi.mock("./hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
  expectOpenedPosition: vi.fn(),
  markPositionLocallyClosed: vi.fn(),
}));
vi.mock("./runtime", () => ({
  getNativeSnapshot: () => ({
    address: account,
    chainId: 125,
    markets: [],
    positions: [],
    walletBalances: {},
    freeCollateral: 0,
  }),
}));
vi.mock("./nativeMetadata", () => ({
  nativeFormLeverage: () => 1,
  toNativeSymbol: (value: string) => value,
}));
vi.mock("./nativeOrderPlan", () => ({
  planNativeOrder: vi.fn(),
  nativeOrderFunding: vi.fn(),
  NativeInsufficientBalanceError: class extends Error {},
}));
vi.mock("./core/perps/calls", () => ({
  buildGetMarketConfig: () => ({ functionName: "getMarketConfig" }),
}));
vi.mock("./core/perps/closeSize", () => ({ planCloseSize: vi.fn() }));
vi.mock("./core/perps/closeRefusal", () => ({
  readableCloseFailure: (error: unknown) => error,
}));
vi.mock("./core/errors/classify", () => ({
  classifyError: () => ({ code: "RPC_REVERT", message: "error" }),
}));
vi.mock("./core/perps/openTolerance", () => ({ openToleranceBps: () => 0 }));
vi.mock("./core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 0 },
}));
vi.mock("./hooks/perps/useContract", () => ({
  getPendingTransactions: () => [],
  readContract: vi.fn(),
  writeContract: vi.fn(),
  waitForTx: vi.fn(),
}));
vi.mock("./nativeClient", () => ({ nativeDeposit: vi.fn() }));

const { cancelNativeOrder, cancelNativeTpSlRows } =
  await import("./nativeTrading");

describe("native TP/SL cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setPositionTpSl.mockResolvedValue({
      transactionHash: "0xset",
      blockNumber: 42n,
    });
    state.cancelOrder.mockResolvedValue({ transactionHash: "0xcancel" });
  });

  it("cancels one side by its own order and leaves the pair alone", async () => {
    await cancelNativeTpSlRows([
      { order_id: "10", native_position_id: "10", native_is_long: false },
    ]);
    expect(state.cancelOrder).toHaveBeenCalledWith(10n);
    expect(state.setPositionTpSl).not.toHaveBeenCalled();
  });

  it("cancels both shown sides of each position in one call per position", async () => {
    await cancelNativeTpSlRows([
      { order_id: "10", native_position_id: "10", native_is_long: false },
      { order_id: "12", native_position_id: "20", native_is_long: true },
      { order_id: "11", native_position_id: "10", native_is_long: false },
      { order_id: "13", native_position_id: "20", native_is_long: true },
    ]);
    expect(state.setPositionTpSl.mock.calls).toEqual([
      [
        {
          positionId: 10n,
          isLong: true,
          takeProfitPrice: 0n,
          stopLossPrice: 0n,
        },
      ],
      [
        {
          positionId: 20n,
          isLong: false,
          takeProfitPrice: 0n,
          stopLossPrice: 0n,
        },
      ],
    ]);
    expect(state.cancelOrder).not.toHaveBeenCalled();
  });

  it("cancels an order without asking for its position or the index", async () => {
    await cancelNativeOrder("10");
    expect(state.cancelOrder).toHaveBeenCalledWith(10n);
    expect(state.getOrderDetails).not.toHaveBeenCalled();
    expect(state.getUserPositionIds).not.toHaveBeenCalled();
  });
});
