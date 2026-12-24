import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001" as const,
  listeners: new Set<() => void>(),
  state: {
    address: "0x0000000000000000000000000000000000000001" as const,
    chainId: 125,
    markets: [
      { symbol: "ETH", mark_price: 3_000 },
      { symbol: "BTC", mark_price: 60_000 },
    ],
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
  sent: [] as any[],
}));

vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({
  getConnectedAddress: () => h.address,
}));
vi.mock("../packages/paxeer-backend/src/core/chain", () => ({
  paxeerChain: { id: 125 },
}));
vi.mock(
  "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile",
  () => ({ PerpsPrecompileABI: [], TimeInForce: { GTC: 3 } }),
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
  PERPS_MARKETS: [
    { marketId: 1, symbol: "ETH", maxLeverage: 20 },
    { marketId: 2, symbol: "BTC", maxLeverage: 20 },
  ],
  DEFAULT_SLIPPAGE_BPS: 50,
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
  subscribeNativeSnapshot: (listener: () => void) => {
    h.listeners.add(listener);
    return () => h.listeners.delete(listener);
  },
  updateNativeSnapshot: (next: any) => {
    Object.assign(h.state, next);
    for (const listener of h.listeners) listener();
  },
}));
vi.mock("../packages/paxeer-backend/src/nativeOrderPlan", () => ({
  planNativeOrder: vi.fn((order: any, mark: number) => {
    const marketId = order.symbol.includes("BTC") ? 2n : 1n;
    const price = marketId === 2n ? 60_000 : mark;
    const quantity = BigInt(
      Math.round(Number(order.order_quantity ?? 1) * 1e18),
    );
    return {
      marketId,
      symbol: marketId === 2n ? "BTC" : "ETH",
      isLong: order.side?.toUpperCase() === "BUY",
      type: "MARKET",
      collateralToken: "0x0000000000000000000000000000000000000002",
      collateralAmount: 10_000_000n,
      leverage: 3n * 10n ** 18n,
      sizeUsd:
        BigInt(Math.round(Number(order.order_quantity ?? 1) * price)) *
        10n ** 18n,
      requestedSizeUsd: 0n,
      quantityBase: quantity,
      triggerPrice: 0n,
      limitPrice: BigInt(price) * 10n ** 18n,
    };
  }),
  nativeOrderFunding: () => h.funding,
  nativeOrderCapacity: () => ({ freeCollateral: 100, maxQty: 100 }),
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
    partialClose: vi.fn(),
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
  nativeDeposit: vi.fn(),
}));
vi.mock("../packages/paxeer-backend/src/core/perps/feeTier", () => ({
  highestPerpsFeeTier: { takerBps: 4.5 },
}));
vi.mock("../packages/paxeer-backend/src/core/perps/marketBound", () => ({
  toleranceBound: (mark: bigint, isLong: boolean, bps: number) =>
    (mark * BigInt(isLong ? 10_000 + bps : 10_000 - bps)) / 10_000n,
  slippageRefusalText: (value: unknown) => `slippage ${value}%`,
}));
vi.mock("../packages/paxeer-backend/src/core/errors/classify", () => ({
  precompileErrorName: (error: any) => error?.data?.errorName ?? null,
  classifyError: (error: any) => ({
    code: "UNKNOWN",
    message: error?.message ?? String(error),
  }),
  makeError: (code: string, message: string) =>
    Object.assign(new Error(message), { code }),
}));
vi.mock("../packages/paxeer-backend/src/core/perps/traderFacingError", () => ({
  traderFacingError: (message: string, cause?: unknown) =>
    Object.assign(new Error(message), { cause }),
}));

const quoteControl = vi.hoisted(() => ({
  calls: 0,
  delays: [] as number[],
  failures: [] as boolean[],
  values: [] as any[],
}));
vi.mock(
  "../packages/paxeer-backend/src/nativeTrading",
  async (importOriginal) => {
    const original = await importOriginal<any>();
    return {
      ...original,
      prepareNativeQuote: vi.fn(async (order: any, mark: number) => {
        const index = quoteControl.calls++;
        const delay = quoteControl.delays[index] ?? 0;
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (quoteControl.failures[index]) throw new Error("quote failed");
        const estimated = quoteControl.values[index]?.estimated ?? true;
        return {
          id: `quote-${index}`,
          key: original.nativeOrderKey(order, 3),
          timestamp: Date.now(),
          estimated,
          closeOnly: false,
          quote: {
            entryPrice: BigInt(Math.round(mark * 1e18)),
            liquidationPrice: 0n,
            priceImpact: 0n,
          },
        };
      }),
    };
  },
);
const { useNativeOrderEntry } =
  await import("../packages/hooks/src/native/useNativeOrderEntry");
const makeOrder = (quantity = "1") => ({
  symbol: "PERP_ETH_USDC",
  side: "BUY",
  order_type: "MARKET",
  order_quantity: quantity,
  slippage: 1,
});
function resetHarness() {
  quoteControl.calls = 0;
  quoteControl.delays = [];
  quoteControl.failures = [];
  quoteControl.values = [];
  h.state.address = h.address;
  h.state.markets = [{ symbol: "ETH", mark_price: 3000 }];
  h.listeners.clear();
}
async function mount(initial = makeOrder()) {
  const React = await import("react");
  const { act, create } = await import("react-test-renderer");
  let currentOrder = initial;
  let latest: ReturnType<typeof useNativeOrderEntry>;
  function Probe() {
    latest = useNativeOrderEntry(currentOrder, 3, () => {});
    return null;
  }
  let renderer: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(Probe));
  });
  return {
    get latest() {
      return latest!;
    },
    tick: async (ms: number) =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      }),
    setOrder: async (next: any) =>
      act(async () => {
        currentOrder = next;
        renderer.update(React.createElement(Probe));
      }),
    unmount: () => renderer.unmount(),
  };
}
describe("native confirmation quote wait on the real hook", () => {
  it("waits for a delayed quote and returns its review", async () => {
    resetHarness();
    quoteControl.delays = [0, 1000];
    const hook = await mount();
    const key = hook.latest.nativeQuoteKey!;
    const waiting = hook.latest.waitForNativeQuote!(key, 3000);
    await hook.tick(250);
    await expect(waiting).resolves.toBe(true);
    expect(quoteControl.calls).toBe(1);
    expect(hook.latest.getNativeQuoteReview?.()).not.toBeNull();
    hook.unmount();
  });

  it("returns false at the deadline while a slow quote remains observable later", async () => {
    resetHarness();
    quoteControl.delays = [3500];
    const hook = await mount();
    const started = Date.now();
    await expect(
      hook.latest.waitForNativeQuote!(hook.latest.nativeQuoteKey!, 300),
    ).resolves.toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    await hook.tick(3500);
    expect(hook.latest.getNativeQuoteReview?.()).not.toBeNull();
    hook.unmount();
  });

  it("does not expose a late answer for the quantity that was replaced", async () => {
    resetHarness();
    quoteControl.delays = [0, 1000];
    const hook = await mount(makeOrder("5"));
    await hook.setOrder(makeOrder("6"));
    await hook.tick(250);
    expect(hook.latest.getNativeQuoteReview?.()).toBeNull();
    hook.unmount();
  });

  it("retries after a failed request on the next price tick", async () => {
    resetHarness();
    quoteControl.failures = [true, false];
    const hook = await mount();
    const waiting = hook.latest.waitForNativeQuote!(
      hook.latest.nativeQuoteKey!,
      3000,
    );
    await hook.tick(350);
    expect(quoteControl.calls).toBe(1);
    await expect(waiting).resolves.toBe(false);
    h.state = {
      ...h.state,
      markets: [{ symbol: "ETH", mark_price: 3001 }],
    };
    for (const listener of h.listeners) listener();
    await hook.tick(20);
    await hook.tick(350);
    expect(quoteControl.calls).toBe(2);
    hook.unmount();
  });
  it("cancels the delayed request on unmount", async () => {
    resetHarness();
    const hook = await mount();
    hook.unmount();
    await hook.tick(350);
    expect(quoteControl.calls).toBe(0);
  });

  it("coalesces rapid quantity edits and does not cancel a queued request on a price tick", async () => {
    resetHarness();
    const hook = await mount(makeOrder("1"));
    await hook.setOrder(makeOrder("12"));
    await hook.setOrder(makeOrder("123"));
    await hook.tick(350);
    expect(quoteControl.calls).toBe(1);
    hook.unmount();
  });

  it("leaves a good quote without a review", async () => {
    resetHarness();
    quoteControl.values = [{ estimated: false }];
    const hook = await mount();
    await hook.tick(350);
    await expect(
      hook.latest.waitForNativeQuote!(hook.latest.nativeQuoteKey!),
    ).resolves.toBe(true);
    expect(quoteControl.calls).toBe(1);
    expect(hook.latest.nativeQuoteReview).toBeNull();
    hook.unmount();
  });

  it("uses an existing quote in the same turn without another request", async () => {
    resetHarness();
    const hook = await mount();
    await hook.tick(350);
    const calls = quoteControl.calls;
    await expect(
      hook.latest.waitForNativeQuote!(hook.latest.nativeQuoteKey!),
    ).resolves.toBe(true);
    expect(quoteControl.calls).toBe(calls);
    hook.unmount();
  });

  it("does not report pending while a fresh quote covers a price tick", async () => {
    resetHarness();
    const hook = await mount();
    await hook.tick(350);
    const key = hook.latest.nativeQuoteKey!;
    quoteControl.delays = [0, 1000];
    h.state = {
      ...h.state,
      markets: [{ symbol: "ETH", mark_price: 3001 }],
    };
    for (const listener of h.listeners) listener();
    await hook.tick(350);
    expect(hook.latest.isNativeQuotePending!(key)).toBe(false);
    hook.unmount();
  });

  it("clears pending in the render after a quote request fails", async () => {
    resetHarness();
    quoteControl.failures = [true];
    const hook = await mount();
    const key = hook.latest.nativeQuoteKey!;
    await hook.tick(350);
    expect(hook.latest.isNativeQuotePending!(key)).toBe(false);
    hook.unmount();
  });

  it("does not return a stale quote review", async () => {
    resetHarness();
    const hook = await mount();
    await hook.tick(350);
    const timestamp = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(timestamp + 120_001);
    expect(hook.latest.getNativeQuoteReview?.()).toBeNull();
    now.mockRestore();
    hook.unmount();
  });

  it("does not mark the hook as mutating while waiting", async () => {
    resetHarness();
    quoteControl.delays = [200];
    const hook = await mount();
    const waiting = hook.latest.waitForNativeQuote!(
      hook.latest.nativeQuoteKey!,
      3000,
    );
    expect(hook.latest.isMutating).toBe(false);
    await hook.tick(250);
    await waiting;
    expect(hook.latest.isMutating).toBe(false);
    hook.unmount();
  });
});
