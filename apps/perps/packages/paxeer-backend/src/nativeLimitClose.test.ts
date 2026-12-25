import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isLong: true,
  positionId: "42",
  details: {
    marketId: 7n,
    sizeBase: 5n * 10n ** 18n,
    sizeUsdAtMark: 60n * 10n ** 18n,
    leverage: 5n * 10n ** 18n,
  },
  placeLimitOrder: vi.fn(),
  planCloseSize: vi.fn(),
  markClosed: vi.fn(),
  refresh: vi.fn(),
  pending: [] as Array<{ hash: `0x${string}` }>,
}));

vi.mock("./core/network/abi/PerpsPrecompile", () => ({
  PerpsPrecompileABI: [],
  TimeInForce: { GTC: 0, IOC: 1, FOK: 2 },
}));
vi.mock("./core/perps/config", () => ({
  PERPS_MARKETS: [{ marketId: 7, symbol: "PAX" }],
  COLLATERAL_TOKENS: {
    usdc: {
      decimals: 6,
      address: "0x0000000000000000000000000000000000000020",
    },
    usdl: {
      decimals: 6,
      address: "0x0000000000000000000000000000000000000021",
    },
  },
}));
vi.mock("./core/network/precompiles", () => ({
  PRECOMPILES: {
    perps: "0x0000000000000000000000000000000000000015",
    launchpad: "0x0000000000000000000000000000000000000016",
    spot: {
      PECOR: "0x0000000000000000000000000000000000000017",
      PECOROrders: "0x0000000000000000000000000000000000000018",
      PECORStopOrders: "0x0000000000000000000000000000000000000019",
    },
  },
}));
vi.mock("./core/chain", () => ({ paxeerChain: { id: 125 } }));
vi.mock("./core/viem/clients", () => ({
  getConnectedAddress: () => "0x0000000000000000000000000000000000000001",
}));
vi.mock("./hooks/perps/usePosition", () => ({
  usePosition: () => ({
    getPositionDetails: vi.fn(async () => state.details),
    closePosition: vi.fn(),
    partialClose: vi.fn(),
  }),
}));
vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({ placeLimitOrder: state.placeLimitOrder }),
}));
vi.mock("./hooks/spot/useSpotApprovals", () => ({ ensureAllowance: vi.fn() }));
vi.mock("./hooks/perps/useQuoter", () => ({ useQuoter: () => ({}) }));
vi.mock("./hooks/perps/usePortfolioStats", () => ({
  markPositionLocallyClosed: state.markClosed,
  refreshPositions: state.refresh,
  expectOpenedPosition: vi.fn(),
}));
vi.mock("./runtime", () => ({
  getNativeSnapshot: () => ({
    address: "0x0000000000000000000000000000000000000001",
    chainId: 125,
    markets: [],
    positions: [
      {
        marketId: 7,
        positionId: state.positionId,
        isLong: state.isLong,
      },
    ],
    walletBalances: { USDC: "0" },
    freeCollateral: "0",
  }),
}));
vi.mock("./nativeMetadata", () => ({
  nativeFormLeverage: () => 5,
  nativeLotSize: () => 10n ** 15n,
  toNativeSymbol: (symbol: string) => symbol.replace("PERP_", "").split("_")[0],
}));
vi.mock("./nativeOrderPlan", () => ({
  planNativeOrder: vi.fn(),
  nativeOrderFunding: vi.fn(),
  NativeInsufficientBalanceError: class extends Error {},
}));
vi.mock("./core/perps/closeSize", () => ({
  planCloseSize: (...args: unknown[]) => state.planCloseSize(...args),
}));
vi.mock("./core/perps/closeRefusal", () => ({
  readableCloseFailure: (error: unknown) => error,
}));
vi.mock("./core/errors/classify", () => ({
  makeError: (code: string, context?: string, cause?: unknown) =>
    Object.assign(new Error(String(cause ?? code)), { code, context, cause }),
  classifyError: (error: unknown) => ({
    code: "RPC_REVERT",
    message: error instanceof Error ? error.message : String(error),
  }),
  precompileErrorName: () => null,
}));
vi.mock("./core/perps/openTolerance", () => ({ openToleranceBps: () => 50 }));
vi.mock("./core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 4.5 },
}));
vi.mock("./nativeClient", () => ({ nativeDeposit: vi.fn() }));
vi.mock("./hooks/perps/useContract", () => ({
  getPendingTransactions: () => state.pending,
  readContract: vi.fn(async () => ({
    tickSize: 10n ** 16n,
    lotSize: 10n ** 15n,
  })),
  TransactionRevertedError: class TransactionRevertedError extends Error {},
  writeContract: vi.fn(),
  waitForTx: vi.fn(),
}));

const { submitNativeOrder } = await import("./nativeTrading");

function reset() {
  state.isLong = true;
  state.positionId = "42";
  state.details = {
    marketId: 7n,
    sizeBase: 5n * 10n ** 18n,
    sizeUsdAtMark: 60n * 10n ** 18n,
    leverage: 5n * 10n ** 18n,
  };
  state.placeLimitOrder.mockReset();
  state.planCloseSize.mockReset();
  state.markClosed.mockReset();
  state.refresh.mockReset();
  state.pending = [];
}

function closeOrder(overrides: Record<string, unknown> = {}) {
  return {
    symbol: "PERP_PAX_USDC",
    side: state.isLong ? "SELL" : "BUY",
    order_type: "LIMIT",
    order_quantity: state.isLong ? "5" : "2.5",
    order_price: "12",
    reduce_only: true,
    native_position_id: state.positionId,
    native_close_all: state.isLong,
    ...overrides,
  };
}

describe("native reduce-only limit closes", () => {
  it("places one opposite-side whole close with GTC, no collateral, and keeps the position visible", async () => {
    reset();
    const receipt = { transactionHash: "0xplaced", blockNumber: 9n, logs: [] };
    state.placeLimitOrder.mockResolvedValue(receipt);

    const result = await submitNativeOrder(closeOrder() as any);

    expect(result.success).toBe(true);
    expect(state.placeLimitOrder).toHaveBeenCalledTimes(1);
    expect(state.placeLimitOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        marketId: 7n,
        isLong: false,
        sizeUsd: 60n * 10n ** 18n,
        limitPrice: 12n * 10n ** 18n,
        timeInForce: 0,
        reduceOnly: true,
        collateralAmount: 0n,
      }),
    );
    expect(state.markClosed).not.toHaveBeenCalled();
    expect(state.refresh).toHaveBeenCalledWith(9n);
  });

  it("rounds a short partial close through the market lot plan", async () => {
    reset();
    state.isLong = false;
    state.planCloseSize.mockReturnValue({
      whole: false,
      targetBase: 2n * 10n ** 18n,
      closeSizeUsd: 20n * 10n ** 18n,
    });
    state.placeLimitOrder.mockResolvedValue({
      transactionHash: "0xpartial",
      blockNumber: 10n,
      logs: [],
    });

    await submitNativeOrder(closeOrder({ native_close_all: false }) as any);

    expect(state.placeLimitOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        isLong: true,
        sizeUsd: 24n * 10n ** 18n,
        reduceOnly: true,
        collateralAmount: 0n,
      }),
    );
    expect(state.planCloseSize).toHaveBeenCalledTimes(1);
    expect(state.markClosed).not.toHaveBeenCalled();
  });

  it("does not send when the venue-side close sizing refuses", async () => {
    reset();
    state.planCloseSize.mockImplementation(() => {
      throw new Error("The close quantity is larger than this position.");
    });

    await expect(
      submitNativeOrder(closeOrder({ native_close_all: false }) as any),
    ).rejects.toThrow("larger than this position");
    expect(state.placeLimitOrder).not.toHaveBeenCalled();
  });

  it("preserves the sent-but-unconfirmed notice when a wallet request is pending", async () => {
    reset();
    state.placeLimitOrder.mockImplementation(async () => {
      state.pending.push({ hash: "0xpending" });
      throw new Error("receipt unavailable");
    });

    await expect(submitNativeOrder(closeOrder() as any)).rejects.toThrow(
      "sent and is not confirmed yet",
    );
  });
});
