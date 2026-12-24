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

const { useNativeOrderEntry } =
  await import("../packages/hooks/src/native/useNativeOrderEntry");
const { prepareNativeQuote, submitNativeOrder, tightenNativeQuote } =
  await import("../packages/paxeer-backend/src/nativeTrading");

const wad = 10n ** 18n;
const order = (
  symbol = "PERP_ETH_USDC",
  side = "BUY",
  quantity = "1",
  slippage: unknown = 1,
) => ({
  symbol,
  side,
  order_type: "MARKET",
  order_quantity: quantity,
  slippage,
});

function reset() {
  h.state.markets = [
    { symbol: "ETH", mark_price: 3_000 },
    { symbol: "BTC", mark_price: 60_000 },
  ];
  h.state.positions = [];
  h.funding = {
    source: "margin",
    requiredAmount: 10_013_500n,
    depositAmount: 0n,
  };
  h.quoteOpen
    .mockReset()
    .mockRejectedValue({ data: { errorName: "PerpsSlippageExceeded" } });
  h.quoteMarket.mockReset().mockImplementation(async (marketId: bigint) => ({
    markPrice: marketId === 2n ? 60_000n * wad : 3_000n * wad,
    maintenanceMarginBps: 500n,
    fundingRate24h: 0n,
  }));
  h.openPosition
    .mockReset()
    .mockResolvedValue({ blockNumber: 1n, transactionHash: "0xopen" });
  h.closePosition
    .mockReset()
    .mockResolvedValue({ blockNumber: 1n, transactionHash: "0xclose" });
  h.listeners.clear();
}

async function renderHook(initial: any) {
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
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
  return {
    get latest() {
      return latest!;
    },
    setOrder: async (next: any) => {
      currentOrder = next;
      await act(async () => {
        renderer.update(React.createElement(Probe));
        await new Promise((resolve) => setTimeout(resolve, 350));
      });
    },
    submit: async (options?: any) => {
      await act(async () => {
        await latest!.submit({ resetOnSuccess: false, ...options });
      });
    },
    unmount: () => renderer.unmount(),
  };
}

describe("native shown bounds", () => {
  it("uses each order's own refused bound across sell, buy, market and size changes", async () => {
    reset();
    const hook = await renderHook(order("PERP_ETH_USDC", "SELL", "1", 1));
    await hook.submit();
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      2_970n * wad,
    );
    await hook.setOrder(order("PERP_ETH_USDC", "BUY", "1", 1));
    await hook.submit();
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      3_030n * wad,
    );
    await hook.setOrder(order("PERP_BTC_USDC", "SELL", "2", 1));
    await hook.submit();
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      59_400n * wad,
    );
    await hook.setOrder(order("PERP_BTC_USDC", "BUY", "3", 1));
    await hook.submit();
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      60_600n * wad,
    );
    hook.unmount();
  });

  it("keeps the shown limit when the mark moves against the trader and tightens when it moves favorably", async () => {
    reset();
    const hook = await renderHook(order("PERP_ETH_USDC", "BUY", "1", 1));
    const shown = hook.latest.nativeQuoteReview!.shownBound;
    await new Promise((resolve) => setTimeout(resolve, 20));
    h.state.markets[0].mark_price = 2_900;
    await hook.submit({ order: { native_shown_bound: shown } });
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      3_030n * wad,
    );
    hook.unmount();
    reset();
    h.quoteMarket.mockResolvedValue({
      markPrice: 2_900n * wad,
      maintenanceMarginBps: 500n,
      fundingRate24h: 0n,
    });
    const refreshed = await prepareNativeQuote(
      order("PERP_ETH_USDC", "BUY", "1", 1),
      2_900,
      3,
    );
    tightenNativeQuote(
      refreshed.id,
      "BUY",
      3_030n * wad,
      refreshed.quote.entryPrice,
    );
    await submitNativeOrder({
      ...order("PERP_ETH_USDC", "BUY", "1", 1),
      native_quote_id: refreshed.id,
    });
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      2_929n * wad,
    );
  });

  it("keys quotes by the text or numeric slippage and never widens a 0.5% setting", async () => {
    reset();
    const hook = await renderHook(order("PERP_ETH_USDC", "BUY", "1", "1"));
    await hook.setOrder(order("PERP_ETH_USDC", "BUY", "1", "0.5"));
    await hook.submit({ order: { slippage: 0.5 } });
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      3_015n * wad,
    );
    await hook.setOrder(order("PERP_ETH_USDC", "BUY", "1", 3));
    await hook.submit();
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      3_090n * wad,
    );
    hook.unmount();
  });

  it("does not publish an answer for an order changed while the quote is pending", async () => {
    reset();
    let delayedReject!: (value: any) => void;
    h.quoteOpen.mockImplementation(
      () => new Promise((_resolve, reject) => (delayedReject = reject)),
    );
    const hook = await renderHook(order("PERP_ETH_USDC", "BUY", "1", 1));
    const ticks = setInterval(() => {
      for (const listener of h.listeners) listener();
    }, 500);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    delayedReject({ data: { errorName: "PerpsSlippageExceeded" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hook.latest.nativeQuoteReview?.estimated).toBe(true);
    clearInterval(ticks);
    hook.unmount();

    reset();
    let resolveQuote!: (value: any) => void;
    h.quoteOpen.mockImplementation(
      () => new Promise((resolve) => (resolveQuote = resolve)),
    );
    const changed = await renderHook(order("PERP_ETH_USDC", "BUY", "1", 1));
    await changed.setOrder(order("PERP_ETH_USDC", "SELL", "1", 1));
    resolveQuote({ entryPrice: 3_000n * wad, sizeUsd: 30n * wad });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(changed.latest.nativeQuoteReview).toBeNull();
    changed.unmount();
  });

  it("passes a good quote through unchanged", async () => {
    reset();
    h.quoteOpen.mockResolvedValue({
      entryPrice: 3_012n * wad,
      sizeUsd: 30n * wad,
    });
    const quote = await prepareNativeQuote(order(), 3_000, 3);
    await submitNativeOrder({ ...order(), native_quote_id: quote.id });
    expect(h.openPosition.mock.calls.at(-1)?.[0].quote.entryPrice).toBe(
      3_012n * wad,
    );
  });

  it("reports whether a fresh good quote is wider than the shown refused bound", async () => {
    reset();
    const refused = await prepareNativeQuote(
      order("PERP_ETH_USDC", "BUY"),
      3_000,
      3,
    );
    const shown = refused.quote.entryPrice;
    h.quoteOpen.mockResolvedValue({
      entryPrice: 3_050n * wad,
      sizeUsd: 30n * wad,
    });
    const good = await prepareNativeQuote(
      order("PERP_ETH_USDC", "BUY"),
      3_000,
      3,
    );
    expect(good.quote.entryPrice > shown).toBe(true);
    expect({ shown, sent: good.quote.entryPrice }).toEqual({
      shown: 3_030n * wad,
      sent: 3_050n * wad,
    });
  });

  it("coalesces two presses into one transaction", async () => {
    reset();
    let release!: () => void;
    h.openPosition.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ blockNumber: 1n, transactionHash: "0xopen" });
        }),
    );
    const hook = await renderHook(order());
    const first = hook.latest.submit({ resetOnSuccess: false });
    const second = hook.latest.submit({ resetOnSuccess: false });
    expect(first).toBe(second);
    for (let i = 0; i < 20 && !release; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await first;
    expect(h.openPosition).toHaveBeenCalledTimes(1);
    hook.unmount();
  });
});
