import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001" as const,
  state: {
    address: "0x0000000000000000000000000000000000000001" as const,
    chainId: 125,
    markets: [{ symbol: "ETH", mark_price: 3_000 }],
    positions: [] as any[],
    freeCollateral: 100,
    walletBalances: { USDC: "0" },
    feeTier: { takerBps: 4.5 },
  },
  funding: { source: "margin", requiredAmount: 10_013_500n, depositAmount: 0n },
  quoteOpen: vi.fn(),
  quoteMarket: vi.fn(),
  openPosition: vi.fn(),
  closePosition: vi.fn(),
  partialClose: vi.fn(),
  nativeDeposit: vi.fn(),
  fundingCalls: 0,
}));

vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({
  getConnectedAddress: () => h.address,
}));
vi.mock("../packages/paxeer-backend/src/core/chain", () => ({
  paxeerChain: { id: 125 },
}));
vi.mock(
  "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile",
  () => ({
    PerpsPrecompileABI: [],
    TimeInForce: { GTC: 3 },
  }),
);
vi.mock("../packages/paxeer-backend/src/core/network/precompiles", () => ({
  PRECOMPILES: {
    perps: "0x0000000000000000000000000000000000001015",
    launchpad: "0x0000000000000000000000000000000000001017",
    spot: {
      PECOR: "0x0000000000000000000000000000000000001021",
      PECOROrders: "0x0000000000000000000000000000000000001022",
      PECORStopOrders: "0x0000000000000000000000000000000000001023",
    },
  },
}));
vi.mock("../packages/paxeer-backend/src/core/perps/config", () => ({
  PERPS_MARKETS: [{ marketId: 1, symbol: "ETH", maxLeverage: 20 }],
  COLLATERAL_TOKENS: {
    usdc: {
      address: "0x0000000000000000000000000000000000000002",
      decimals: 6,
    },
    usdl: {
      address: "0x0000000000000000000000000000000000000003",
      decimals: 6,
    },
  },
}));
vi.mock("../packages/paxeer-backend/src/nativeMetadata", () => ({
  nativeLotSize: () => 1n,
  nativeFormLeverage: () => 3,
  toNativeSymbol: (value: string) =>
    value.replace("PERP_", "").replace("_USDC", ""),
}));
vi.mock("../packages/paxeer-backend/src/runtime", () => ({
  getNativeSnapshot: () => h.state,
}));
vi.mock("../packages/paxeer-backend/src/nativeOrderPlan", () => ({
  planNativeOrder: vi.fn((order: any) => ({
    marketId: 1n,
    symbol: "ETH",
    isLong: order.side?.toUpperCase() === "BUY",
    type: "MARKET",
    collateralToken: "0x0000000000000000000000000000000000000002",
    collateralAmount: 10_000_000n,
    leverage: 3n * 10n ** 18n,
    sizeUsd: 30n * 10n ** 18n,
    requestedSizeUsd: 30n * 10n ** 18n,
    quantityBase: BigInt(Math.round(Number(order.order_quantity ?? 10) * 1e18)),
    triggerPrice: 0n,
    limitPrice: 3_000n * 10n ** 18n,
  })),
  nativeOrderFunding: () => {
    h.fundingCalls += 1;
    return h.funding;
  },
  NativeInsufficientBalanceError: class extends Error {},
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useQuoter", () => ({
  useQuoter: () => ({
    quoteOpenPosition: h.quoteOpen,
    quoteMarket: h.quoteMarket,
  }),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/usePosition", () => ({
  usePosition: () => ({
    openPosition: h.openPosition,
    closePosition: h.closePosition,
    partialClose: h.partialClose,
  }),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({}),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
  markPositionLocallyClosed: vi.fn(),
}));
vi.mock("../packages/paxeer-backend/src/hooks/spot/useSpotApprovals", () => ({
  ensureAllowance: vi.fn(),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useContract", () => ({
  readContract: vi.fn(),
  writeContract: vi.fn(),
  waitForTx: vi.fn(),
  getPendingTransactions: vi.fn(() => []),
  TransactionRevertedError: class TransactionRevertedError extends Error {},
}));
vi.mock("../packages/paxeer-backend/src/nativeClient", () => ({
  nativeDeposit: (...args: any[]) => h.nativeDeposit(...args),
}));
vi.mock("../packages/paxeer-backend/src/core/perps/openTolerance", () => ({
  openToleranceBps: (value: unknown) => Number(value ?? 1) * 100,
}));
vi.mock("../packages/paxeer-backend/src/core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 4.5 },
}));
vi.mock("../packages/paxeer-backend/src/core/perps/marketBound", () => ({
  toleranceBound: (mark: bigint, isLong: boolean, bps: number) =>
    (mark * BigInt(isLong ? 10_000 + bps : 10_000 - bps)) / 10_000n,
  slippageRefusalText: (value: unknown, options?: any) =>
    `slippage ${value}% ${options?.transactionSent ? "order was sent" : options?.depositCompleted ? "deposit went through and no order was placed" : "Nothing was sent"}`,
}));
vi.mock("../packages/paxeer-backend/src/core/errors/classify", () => ({
  precompileErrorName: (error: any) => error?.data?.errorName ?? null,
  classifyError: (error: any) => ({ message: error?.message ?? String(error) }),
}));
vi.mock("../packages/paxeer-backend/src/core/perps/traderFacingError", () => ({
  traderFacingError: (message: string, cause?: unknown) =>
    Object.assign(new Error(message), { cause }),
}));

const { prepareNativeQuote, submitNativeOrder } =
  await import("../packages/paxeer-backend/src/nativeTrading");

const order = (side = "BUY", slippage = 1) => ({
  symbol: "PERP_ETH_USDC",
  side,
  order_type: "MARKET",
  order_quantity: "10",
  slippage,
});

function reset() {
  h.state.positions = [];
  h.funding = {
    source: "margin",
    requiredAmount: 10_013_500n,
    depositAmount: 0n,
  };
  h.quoteOpen.mockReset();
  h.quoteMarket.mockReset();
  h.openPosition
    .mockReset()
    .mockResolvedValue({ blockNumber: 1n, transactionHash: "0xopen" });
  h.closePosition
    .mockReset()
    .mockResolvedValue({ blockNumber: 1n, transactionHash: "0xclose" });
  h.partialClose.mockReset();
  h.nativeDeposit.mockReset();
  h.fundingCalls = 0;
  h.quoteMarket.mockResolvedValue({
    markPrice: 3_000n * 10n ** 18n,
    maintenanceMarginBps: 500n,
    fundingRate24h: 0n,
  });
}

describe("xtrades market-bound send paths", () => {
  it("uses one whole close for an exact held opposite position", async () => {
    reset();
    h.state.positions = [
      {
        marketId: 1,
        isLong: false,
        sizeBase: 10n * 10n ** 18n,
        positionId: 42,
      },
    ];
    h.quoteOpen.mockRejectedValue({
      data: { errorName: "PerpsUnknownPosition" },
    });
    const quote = await prepareNativeQuote(order(), 3_000, 3);
    await submitNativeOrder({ ...order(), native_quote_id: quote.id });
    expect(h.closePosition).toHaveBeenCalledWith(42n, 100);
    expect(h.openPosition).not.toHaveBeenCalled();
  });

  it("does not turn a smaller opposite order into a whole close", async () => {
    reset();
    h.state.positions = [
      {
        marketId: 1,
        isLong: false,
        sizeBase: 10n * 10n ** 18n,
        positionId: 42,
      },
    ];
    h.quoteOpen.mockRejectedValue({
      data: { errorName: "PerpsUnknownPosition" },
    });
    await expect(
      prepareNativeQuote({ ...order(), order_quantity: "5" }, 3_000, 3),
    ).rejects.toMatchObject({ data: { errorName: "PerpsUnknownPosition" } });
    expect(h.closePosition).not.toHaveBeenCalled();
  });

  it.each([
    ["BUY", 0.1, 3_003n * 10n ** 18n],
    ["SELL", 0.1, 2_997n * 10n ** 18n],
    ["BUY", 3, 3_090n * 10n ** 18n],
    ["SELL", 3, 2_910n * 10n ** 18n],
  ])(
    "sends one bounded market order after a slippage quote refusal (%s %s%%)",
    async (side, slippage, expected) => {
      reset();
      h.quoteOpen.mockRejectedValue({
        data: { errorName: "PerpsSlippageExceeded" },
      });
      const quote = await prepareNativeQuote(order(side, slippage), 3_000, 3);
      await submitNativeOrder({
        ...order(side, slippage),
        native_quote_id: quote.id,
      });
      expect(h.openPosition).toHaveBeenCalledTimes(1);
      expect(h.openPosition.mock.calls[0][0].quote.entryPrice).toBe(expected);
    },
  );

  it("does not ask the wallet when a wallet-funded quote refuses", async () => {
    reset();
    h.funding = {
      source: "wallet",
      requiredAmount: 10_013_500n,
      depositAmount: 0n,
    };
    h.quoteOpen.mockRejectedValue({
      data: { errorName: "PerpsSlippageExceeded" },
    });
    await expect(prepareNativeQuote(order(), 3_000, 3)).rejects.toThrow(
      /Nothing was sent/,
    );
    expect(h.openPosition).not.toHaveBeenCalled();
  });

  it.each(["PerpsMinOrderValue", "PerpsLotSize", "NetworkFailure"])(
    "keeps %s as its own quote failure without a fallback",
    async (errorName) => {
      reset();
      h.quoteOpen.mockRejectedValue({
        data: { errorName },
        message: errorName,
      });
      await expect(prepareNativeQuote(order(), 3_000, 3)).rejects.toMatchObject(
        { data: { errorName } },
      );
      expect(h.quoteMarket).not.toHaveBeenCalled();
      expect(h.openPosition).not.toHaveBeenCalled();
    },
  );

  it("uses the funding amount that was quoted in the sent plan", async () => {
    reset();
    h.quoteOpen.mockResolvedValue({
      entryPrice: 3_000n * 10n ** 18n,
      sizeUsd: 30n * 10n ** 18n,
    });
    const quote = await prepareNativeQuote(order(), 3_000, 3);
    await submitNativeOrder({ ...order(), native_quote_id: quote.id });
    expect(h.openPosition.mock.calls[0][0].collateralAmount).toBe(10_000_000n);
  });

  it("reports a refusal after a real deposit as deposited with no order", async () => {
    reset();
    let calls = 0;
    h.funding = {
      source: "split",
      requiredAmount: 10_013_500n,
      depositAmount: 4_000_000n,
    };
    h.nativeDeposit.mockImplementation(async () => {
      h.funding = {
        source: "margin",
        requiredAmount: 10_013_500n,
        depositAmount: 0n,
      };
    });
    h.quoteOpen.mockImplementation(async () => {
      calls += 1;
      if (calls === 1)
        return { entryPrice: 3_000n * 10n ** 18n, sizeUsd: 30n * 10n ** 18n };
      throw { data: { errorName: "PerpsMinOrderValue" }, message: "too small" };
    });
    const quote = await prepareNativeQuote(order(), 3_000, 3);
    await expect(
      submitNativeOrder({ ...order(), native_quote_id: quote.id }),
    ).rejects.toThrow(/deposit went through and is in your trading balance/);
    expect(h.openPosition).not.toHaveBeenCalled();
  });

  it("passes the trader tolerance to whole and partial position closes", async () => {
    reset();
    h.state.positions = [
      { marketId: 1, isLong: true, sizeBase: 10n * 10n ** 18n, positionId: 7 },
    ];
    h.quoteOpen.mockRejectedValue({
      data: { errorName: "PerpsUnknownPosition" },
    });
    const quote = await prepareNativeQuote({ ...order("SELL", 3) }, 3_000, 3);
    await submitNativeOrder({ ...order("SELL", 3), native_quote_id: quote.id });
    expect(h.closePosition).toHaveBeenCalledWith(7n, 300);
  });

  it("says the close was sent when its mined receipt reverts", async () => {
    reset();
    h.state.positions = [
      { marketId: 1, isLong: true, sizeBase: 10n * 10n ** 18n, positionId: 8 },
    ];
    h.quoteOpen.mockRejectedValue({
      data: { errorName: "PerpsUnknownPosition" },
    });
    const { TransactionRevertedError } =
      await import("../packages/paxeer-backend/src/hooks/perps/useContract");
    h.closePosition.mockRejectedValue(
      Object.assign(new TransactionRevertedError("0xhash" as `0x${string}`), {
        data: { errorName: "PerpsSlippageExceeded" },
      }),
    );
    const quote = await prepareNativeQuote({ ...order("SELL", 1) }, 3_000, 3);
    await expect(
      submitNativeOrder({ ...order("SELL", 1), native_quote_id: quote.id }),
    ).rejects.toThrow(/order was sent/i);
    expect(h.closePosition).toHaveBeenCalledTimes(1);
  });
});
