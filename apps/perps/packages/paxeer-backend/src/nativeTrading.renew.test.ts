import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  snapshot: {
    address: "0x0000000000000000000000000000000000000001" as const,
    chainId: 125,
    markets: [{ symbol: "PAX-USDC", mark_price: 2.6 }],
    positions: [] as any[],
    walletBalances: { USDC: "100" },
    freeCollateral: 100,
    feeTier: { takerBps: 4.5 },
  },
  funding: [] as any[],
  placed: [] as any[],
  deposits: [] as any[],
}));

vi.mock("./core/network/abi/PerpsPrecompile", () => ({
  PerpsPrecompileABI: [],
  TimeInForce: { GTC: 3 },
}));
vi.mock("./core/perps/config", () => ({
  PERPS_MARKETS: [{ marketId: 1, symbol: "PAX-USDC", maxLeverage: 20 }],
  COLLATERAL_TOKENS: {
    usdc: {
      decimals: 6,
      address: "0x0000000000000000000000000000000000000002",
    },
    usdl: {
      decimals: 6,
      address: "0x0000000000000000000000000000000000000003",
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
  getConnectedAddress: () => state.snapshot.address,
}));
vi.mock("./runtime", () => ({ getNativeSnapshot: () => state.snapshot }));
vi.mock("./nativeMetadata", () => ({
  nativeFormLeverage: () => 5,
  nativeLotSize: () => undefined,
  toNativeSymbol: (symbol: string) => symbol,
}));
vi.mock("./nativeClient", () => ({
  nativeDeposit: vi.fn(async (input) => state.deposits.push(input)),
}));
vi.mock("./hooks/perps/usePosition", () => ({
  usePosition: () => ({
    closePosition: vi.fn(),
    partialClose: vi.fn(),
    getPositionDetails: vi.fn(async () => ({
      marketId: 1n,
      sizeBase: 5n * 10n ** 18n,
      sizeUsdAtMark: 13n * 10n ** 18n,
      leverage: 5n * 10n ** 18n,
    })),
  }),
}));
vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({
    placeLimitOrder: vi.fn(async (input) => {
      state.placed.push(input);
      return { blockNumber: 1n, transactionHash: "0x1" };
    }),
    placeStopLimitOrder: vi.fn(),
  }),
}));
vi.mock("./hooks/perps/useQuoter", () => ({ useQuoter: () => ({}) }));
vi.mock("./hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
  expectOpenedPosition: vi.fn(),
}));
vi.mock("./hooks/spot/useSpotApprovals", () => ({ ensureAllowance: vi.fn() }));
vi.mock("./hooks/perps/useContract", () => ({
  getPendingTransactions: () => [],
  readContract: vi.fn(async () => ({ lotSize: 10n ** 15n })),
  writeContract: vi.fn(),
  waitForTx: vi.fn(),
  TransactionRevertedError: class TransactionRevertedError extends Error {},
}));
vi.mock("./core/perps/closeRefusal", () => ({
  readableCloseFailure: (error: unknown) => error,
}));
vi.mock("./core/errors/classify", () => ({
  makeError: (_code: string, message?: string) => new Error(message ?? _code),
  classifyError: (error: unknown) => ({
    code: "RPC_REVERT",
    message: String(error),
  }),
  precompileErrorName: () => null,
}));
vi.mock("./core/perps/openTolerance", () => ({ openToleranceBps: () => 50 }));
vi.mock("./core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 4.5 },
}));
vi.mock("./nativeOrderPlan", () => ({
  planNativeOrder: () => ({
    marketId: 1n,
    symbol: "PAX-USDC",
    isLong: true,
    type: "LIMIT",
    collateralToken: "0x0000000000000000000000000000000000000002",
    collateralAmount: 2_000_000n,
    leverage: 5n * 10n ** 18n,
    sizeUsd: 13n * 10n ** 18n,
    requestedSizeUsd: 13n * 10n ** 18n,
    quantityBase: 5n * 10n ** 18n,
    triggerPrice: 2_600000000000000000n,
    limitPrice: 2_600000000000000000n,
  }),
  nativeOrderFunding: () => state.funding.shift(),
  NativeInsufficientBalanceError: class extends Error {},
}));

const { submitNativeOrder } = await import("./nativeTrading");

const order = {
  symbol: "PAX-USDC",
  side: "BUY",
  order_type: "LIMIT",
  order_quantity: 5,
  order_price: 2.6,
};

describe("renew native submission", () => {
  beforeEach(() => {
    state.funding = [];
    state.placed.length = 0;
    state.deposits.length = 0;
    state.snapshot.positions = [];
  });

  it("asks once for an opening margin order and places one unmarked order", async () => {
    state.funding = [
      { source: "margin", requiredAmount: 2_000_000n, depositAmount: 0n },
    ];
    const review = vi.fn(async () => true);
    await submitNativeOrder(order, { beforeWalletFunding: review });
    expect(review).toHaveBeenCalledTimes(1);
    expect(state.placed).toHaveLength(1);
    expect(state.placed[0].reduceOnly).toBe(false);
  });

  it("sends nothing when the opening confirmation is declined", async () => {
    state.funding = [
      { source: "margin", requiredAmount: 2_000_000n, depositAmount: 0n },
    ];
    const result = await submitNativeOrder(order, {
      beforeWalletFunding: async () => false,
    });
    expect(result.data.cancelled).toBe(true);
    expect(state.placed).toHaveLength(0);
  });

  it("refuses a wallet amount that grows after confirmation", async () => {
    state.funding = [
      {
        source: "split",
        requiredAmount: 2_000_000n,
        depositAmount: 1_000_000n,
      },
      {
        source: "split",
        requiredAmount: 2_000_000n,
        depositAmount: 1_000_001n,
      },
    ];
    await expect(
      submitNativeOrder(order, { beforeWalletFunding: async () => true }),
    ).rejects.toThrow("Funding increased after confirmation");
    expect(state.deposits).toHaveLength(0);
    expect(state.placed).toHaveLength(0);
  });

  it("refuses reduce-only renewals without a matching position", async () => {
    state.snapshot.positions = [];
    await expect(
      submitNativeOrder({ ...order, reduce_only: true }),
    ).rejects.toThrow("There is no open position this order could reduce.");
    expect(state.placed).toHaveLength(0);
  });

  it("renews a reduce-only order as a resting reduce-only order without asking", async () => {
    state.snapshot.positions = [{ positionId: "9", marketId: 1, isLong: true }];
    const review = vi.fn(async () => true);
    await submitNativeOrder(
      { ...order, side: "SELL", reduce_only: true },
      { beforeWalletFunding: review },
    );
    expect(review).not.toHaveBeenCalled();
    expect(state.deposits).toHaveLength(0);
    expect(state.placed).toHaveLength(1);
    expect(state.placed[0]).toMatchObject({
      reduceOnly: true,
      isLong: false,
      collateralAmount: 0n,
      limitPrice: 2_600000000000000000n,
      sizeUsd: 13n * 10n ** 18n,
    });
  });

  it("refuses a reduce-only renewal larger than the open position", async () => {
    state.snapshot.positions = [{ positionId: "9", marketId: 1, isLong: true }];
    await expect(
      submitNativeOrder({
        ...order,
        side: "SELL",
        order_quantity: 6,
        reduce_only: true,
      }),
    ).rejects.toThrow("The close quantity is larger than this position.");
    expect(state.placed).toHaveLength(0);
  });
});
