import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001" as const,
  pending: [] as Array<{ hash: `0x${string}` }>,
  detailsCalls: 0,
  orderCalls: 0,
  filledBase: 0n,
  cancelLate: false,
  cancelReadFails: false,
  replacementLate: false,
  replacementFound: false,
  duplicate: false,
  rejectOnce: false,
  simulationError: null as unknown,
  simulationDelay: 0,
  placed: [] as any[],
}));
let orderId = "100";

vi.mock("./core/network/abi/PerpsPrecompile", () => ({
  PerpsPrecompileABI: [],
  TimeInForce: { GTC: 3 },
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
  getConnectedAddress: () => state.address,
}));
vi.mock("./hooks/perps/usePosition", () => ({ usePosition: () => ({}) }));
vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: vi.fn(),
}));
vi.mock("./hooks/spot/useSpotApprovals", () => ({ ensureAllowance: vi.fn() }));
vi.mock("./hooks/perps/useQuoter", () => ({ useQuoter: () => ({}) }));
vi.mock("./hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
  expectOpenedPosition: vi.fn(),
}));
vi.mock("./runtime", () => ({
  getNativeSnapshot: () => ({
    address: state.address,
    chainId: 125,
    markets: [],
    positions: [],
    walletBalances: { USDC: "100" },
    freeCollateral: "100",
    feeTier: { takerBps: 4.5 },
  }),
}));
vi.mock("./nativeMetadata", () => ({
  nativeFormLeverage: () => 5,
  toNativeSymbol: (symbol: string) => symbol,
}));
vi.mock("./nativeOrderPlan", () => ({
  planNativeOrder: vi.fn(),
  nativeOrderFunding: vi.fn(),
  NativeInsufficientBalanceError: class extends Error {},
}));
vi.mock("./core/perps/calls", () => ({
  buildGetMarketConfig: () => ({ functionName: "getMarketConfig" }),
  buildPlaceLimitOrder: (input: unknown) => ({
    address: "0x0000000000000000000000000000000000000015",
    abi: [],
    functionName: "placeOrder",
    args: [input],
  }),
  buildPlaceStopLimitOrder: (input: unknown) => ({
    address: "0x0000000000000000000000000000000000000015",
    abi: [],
    functionName: "placeOrder",
    args: [input],
  }),
}));
vi.mock("./core/perps/closeSize", () => ({ planCloseSize: vi.fn() }));
vi.mock("./core/perps/closeRefusal", () => ({
  readableCloseFailure: (error: unknown) => error,
}));
vi.mock("./core/errors/classify", () => ({
  makeError: (code: string, context?: string, cause?: unknown) => ({
    code,
    context,
    cause,
  }),
  classifyError: (error: unknown) => {
    const errorName =
      error && typeof error === "object" && "data" in error
        ? ((error as { data?: { errorName?: unknown } }).data?.errorName as
            | string
            | undefined)
        : undefined;
    return {
      code:
        error instanceof Error && error.message.includes("reject")
          ? "WALLET_USER_REJECTED"
          : "RPC_REVERT",
      message:
        errorName === "PerpsMinOrderValue"
          ? "This order is too small for this market. Enter a larger amount."
          : error instanceof Error
            ? error.message
            : String(error),
    };
  },
  precompileErrorName: (error: unknown) =>
    error && typeof error === "object" && "data" in error
      ? ((error as { data?: { errorName?: unknown } }).data?.errorName as
          | string
          | null)
      : null,
}));
vi.mock("./core/perps/openTolerance", () => ({ openToleranceBps: () => 50 }));
vi.mock("./core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 4.5 },
}));
vi.mock("./nativeClient", () => ({ nativeDeposit: vi.fn() }));
vi.mock("./hooks/perps/useContract", () => ({
  getPendingTransactions: () => state.pending,
  readContract: vi.fn(async (call: { functionName?: string }) => {
    if (call.functionName === "placeOrder") {
      if (state.simulationDelay)
        await new Promise((resolve) =>
          setTimeout(resolve, state.simulationDelay),
        );
      if (state.simulationError) throw state.simulationError;
    }
    return { tickSize: 10n ** 16n, lotSize: 10n ** 15n };
  }),
  TransactionRevertedError: class TransactionRevertedError extends Error {},
  writeContract: vi.fn(),
  waitForTx: vi.fn(async (hash: `0x${string}`) => {
    if (state.replacementLate && hash === "0xreplace")
      throw new Error("receipt unavailable");
    return { transactionHash: "0xcancel" };
  }),
}));

const { replaceNativeLimitOrder, discardNativeOrderReplacement } =
  await import("./nativeTrading");

const existing = {
  active: true,
  isLong: true,
  orderType: 0,
  timeInForce: 3,
  reduceOnly: false,
  marketId: 7n,
  limitPrice: 2_400000000000000000n,
  triggerPrice: 0n,
  sizeBase: 10n * 10n ** 18n,
  filledBase: 0n,
  leverage: 5n * 10n ** 18n,
  collateralToken: "0x0000000000000000000000000000000000000001" as const,
  collateralAmount: 10_000_000n,
};

function reset() {
  orderId = String(Number(orderId) + 1);
  Object.assign(state, {
    pending: [],
    detailsCalls: 0,
    orderCalls: 0,
    filledBase: 0n,
    cancelLate: false,
    cancelReadFails: false,
    replacementLate: false,
    replacementFound: false,
    duplicate: false,
    rejectOnce: false,
    simulationError: null,
    simulationDelay: 0,
    placed: [],
  });
}

function orders(order = existing) {
  return {
    // viem answers getOrder's separate outputs as a list in the ABI's order.
    getOrder: vi.fn(async () => [
      "0x0000000000000000000000000000000000000002",
      order.marketId,
      order.isLong,
      order.orderType,
      order.triggerPrice,
      order.limitPrice,
      24n * 10n ** 18n,
      existing.leverage,
      existing.collateralToken,
      existing.collateralAmount,
      state.orderCalls++ === 0,
    ]),
    getOrderDetails: vi.fn(async () => {
      state.detailsCalls += 1;
      if (state.cancelReadFails && state.detailsCalls > 2)
        throw new Error("details unavailable");
      const { active, collateralToken, collateralAmount, ...details } = order;
      return {
        ...details,
        filledBase: state.filledBase,
        ...(state.replacementFound && state.placed[0]
          ? { cloid: state.placed[0].cloid }
          : {}),
      };
    }),
    getUserOrderIds: vi.fn(async () => (state.replacementFound ? [9n] : [])),
    cancelOrder: vi.fn(async () => {
      if (state.cancelLate) {
        state.pending.push({ hash: "0xcancel" });
        throw new Error("wallet request timed out");
      }
      return { transactionHash: "0xcancel" };
    }),
    placeLimitOrder: vi.fn(async (input: any) => {
      state.placed.push(input);
      if (state.rejectOnce) {
        state.rejectOnce = false;
        throw new Error("reject");
      }
      if (state.duplicate) throw new Error("PerpsDuplicateCloid");
      if (state.replacementLate) {
        state.pending.push({ hash: "0xreplace" });
        throw new Error("wallet request timed out");
      }
      return { transactionHash: "0xreplace" };
    }),
    placeStopLimitOrder: vi.fn(async (input: any) => {
      state.placed.push(input);
      if (state.rejectOnce) {
        state.rejectOnce = false;
        throw new Error("reject");
      }
      if (state.duplicate) throw new Error("PerpsDuplicateCloid");
      if (state.replacementLate) {
        state.pending.push({ hash: "0xreplace" });
        throw new Error("wallet request timed out");
      }
      return { transactionHash: "0xreplace" };
    }),
  };
}

async function start(
  fakeOrders: ReturnType<typeof orders>,
  quantity = 10,
  order = existing,
) {
  const module = await import("./hooks/perps/usePerpsOrders");
  vi.mocked(module.usePerpsOrders).mockReturnValue(fakeOrders as any);
  return replaceNativeLimitOrder(orderId, { quantity, price: 2.4 });
}

const stopExisting = {
  ...existing,
  orderType: 1,
  triggerPrice: 2_500000000000000000n,
};

describe("replaceNativeLimitOrder", () => {
  it("refuses a chain minimum before cancelling and keeps the old order", async () => {
    reset();
    state.simulationError = { data: { errorName: "PerpsMinOrderValue" } };
    const fake = orders();
    await expect(start(fake)).rejects.toThrow(
      "This order is too small for this market. Enter a larger amount. Your order is unchanged.",
    );
    expect(fake.cancelOrder).not.toHaveBeenCalled();
  });

  it("continues after a simulation refusal caused by collateral", async () => {
    reset();
    state.simulationError = {
      data: { errorName: "PerpsInsufficientCollateral" },
    };
    const fake = orders();
    const result = await start(fake);
    expect(result.success).toBe(true);
    expect(fake.cancelOrder).toHaveBeenCalledTimes(1);
    expect(state.placed).toHaveLength(1);
  });

  it("continues after a simulation without revert data", async () => {
    reset();
    state.simulationError = new Error("execution reverted");
    const fake = orders();
    const result = await start(fake);
    expect(result.success).toBe(true);
    expect(fake.cancelOrder).toHaveBeenCalledTimes(1);
  });

  it("continues after the bounded simulation timeout", async () => {
    reset();
    state.simulationDelay = 3_100;
    const fake = orders();
    const started = Date.now();
    const result = await start(fake);
    expect(Date.now() - started).toBeLessThan(3_500);
    expect(result.success).toBe(true);
    expect(fake.cancelOrder).toHaveBeenCalledTimes(1);
  });

  it("simulates and sends one replacement with the same arguments", async () => {
    reset();
    const fake = orders();
    const result = await start(fake);
    const contract = await import("./hooks/perps/useContract");
    const simulation = vi
      .mocked(contract.readContract)
      .mock.calls.filter(([call]) => call.functionName === "placeOrder")
      .at(-1);
    expect(result.success).toBe(true);
    expect(fake.cancelOrder).toHaveBeenCalledTimes(1);
    expect(state.placed).toHaveLength(1);
    expect(simulation?.[0].account).toBe(state.address);
    expect(simulation?.[0].args?.[0]).toMatchObject({
      marketId: state.placed[0].marketId,
      isLong: state.placed[0].isLong,
      limitPrice: state.placed[0].limitPrice,
      sizeUsd: state.placed[0].sizeUsd,
      leverage: state.placed[0].leverage,
      collateralAmount: state.placed[0].collateralAmount,
      timeInForce: state.placed[0].timeInForce,
      reduceOnly: state.placed[0].reduceOnly,
    });
    expect(simulation?.[0].args?.[0].cloid).toBe(state.placed[0].cloid);
  });

  it("carries the existing stop trigger through simulation and placement", async () => {
    reset();
    const fake = orders(stopExisting);
    const result = await start(fake, 10, stopExisting);
    expect(result.success).toBe(true);
    expect(state.placed[0].triggerPrice).toBe(stopExisting.triggerPrice);
  });

  it("re-reads fills after a late cancellation and proposes only the rest", async () => {
    reset();
    state.cancelLate = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("cancellation was sent");
    state.filledBase = 3n * 10n ** 18n;
    const result = await replaceNativeLimitOrder(orderId, {
      quantity: 10,
      price: 2.4,
    });
    expect(result.data.replacement_pending).toBe(true);
    expect(result.data.replacement_quantity).toBe("7");
    expect(state.placed).toHaveLength(0);
    const retry = await replaceNativeLimitOrder(orderId, {
      quantity: 7,
      price: 2.4,
    });
    expect(retry.data.replaced_quantity).toBe("7");
    expect(state.placed).toHaveLength(1);
  });

  it("carries the stop trigger after a late cancellation retry", async () => {
    reset();
    state.cancelLate = true;
    const fake = orders(stopExisting);
    await expect(start(fake, 10, stopExisting)).rejects.toThrow(
      "cancellation was sent",
    );
    state.filledBase = 3n * 10n ** 18n;
    await replaceNativeLimitOrder(orderId, { quantity: 7, price: 2.4 });
    await replaceNativeLimitOrder(orderId, { quantity: 7, price: 2.4 });
    expect(state.placed[0].triggerPrice).toBe(stopExisting.triggerPrice);
  });

  it("refuses an order the chain says is closed, before any cancellation", async () => {
    reset();
    state.orderCalls = 1;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("no longer open");
    expect(fake.cancelOrder).not.toHaveBeenCalled();
  });

  it("does not place when the post-cancel fill read fails", async () => {
    reset();
    state.cancelReadFails = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("final filled quantity");
    await expect(
      replaceNativeLimitOrder(orderId, { quantity: 10, price: 2.4 }),
    ).rejects.toThrow("final filled quantity");
    expect(state.placed).toHaveLength(0);
  });

  it("places the entered size when nothing filled during cancellation", async () => {
    reset();
    const fake = orders();
    const result = await start(fake);
    expect(result.data.replaced_quantity).toBe("10");
    expect(state.placed).toHaveLength(1);
  });

  it("keeps an unknown replacement from sending a second transaction", async () => {
    reset();
    state.replacementLate = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("not confirmed yet");
    discardNativeOrderReplacement(orderId);
    await expect(
      replaceNativeLimitOrder(orderId, { quantity: 10, price: 2.4 }),
    ).rejects.toThrow("outcome is still unknown");
    expect(state.placed).toHaveLength(1);
  });

  it("carries the stop trigger when an unconfirmed replacement is found", async () => {
    reset();
    state.replacementLate = true;
    const fake = orders(stopExisting);
    await expect(start(fake, 10, stopExisting)).rejects.toThrow(
      "not confirmed yet",
    );
    state.replacementFound = true;
    await replaceNativeLimitOrder(orderId, { quantity: 10, price: 2.4 });
    expect(state.placed[0].triggerPrice).toBe(stopExisting.triggerPrice);
  });

  it("accepts a late replacement receipt when its order is found", async () => {
    reset();
    state.replacementLate = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("not confirmed yet");
    state.replacementFound = true;
    const result = await replaceNativeLimitOrder(orderId, {
      quantity: 10,
      price: 2.4,
    });
    expect(result.success).toBe(true);
    expect(state.placed).toHaveLength(1);
  });

  it("handles a duplicate cloid as the earlier replacement", async () => {
    reset();
    state.duplicate = true;
    state.replacementFound = true;
    const fake = orders();
    const result = await start(fake);
    expect(result.success).toBe(true);
    expect(state.placed).toHaveLength(1);
  });

  it("keeps the replacement attempt after a wallet refusal and accepts new values", async () => {
    reset();
    state.rejectOnce = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("declined");
    const result = await replaceNativeLimitOrder(orderId, {
      quantity: 5,
      price: 2.4,
    });
    expect(result.data.replaced_quantity).toBe("5");
    expect(state.placed).toHaveLength(2);
  });

  it("carries the stop trigger after a placement refusal retry", async () => {
    reset();
    state.rejectOnce = true;
    const fake = orders(stopExisting);
    await expect(start(fake, 10, stopExisting)).rejects.toThrow("declined");
    await replaceNativeLimitOrder(orderId, { quantity: 5, price: 2.4 });
    expect(state.placed[1].triggerPrice).toBe(stopExisting.triggerPrice);
  });

  it("keeps a late cancellation attempt when the dialog closes and reopens", async () => {
    reset();
    state.cancelLate = true;
    const fake = orders();
    await expect(start(fake)).rejects.toThrow("cancellation was sent");
    discardNativeOrderReplacement(orderId);
    state.filledBase = 3n * 10n ** 18n;
    const result = await replaceNativeLimitOrder(orderId, {
      quantity: 10,
      price: 2.4,
    });
    expect(result.data.replacement_pending).toBe(true);
    expect(state.placed).toHaveLength(0);
  });
});
