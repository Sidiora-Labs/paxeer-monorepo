// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  formatUnits,
  parseUnits,
} from "viem";
import { PerpsPrecompileABI } from "./core/network/abi/PerpsPrecompile";
import {
  nativeOrderCapacity,
  nativeOrderFunding,
  planNativeOrder,
} from "./nativeOrderPlan";
import {
  prepareNativeQuote,
  executeNativeOrder,
  recoverOpening,
  cancelNativeOrder,
  openingState,
} from "./nativeTrading";
import { fixedLimit, marketSizes } from "./nativeMarketFunding";
import { PRECOMPILES } from "./core/network/precompiles";
import { PRECOMPILE_ERROR_CODES } from "./core/errors/classify";

const sim = vi.hoisted(() => ({
  owner: "0x0000000000000000000000000000000000000001" as const,
  mark: 100n * 10n ** 18n,
  allowance: 0n,
  available: "5",
  bookPrice: "100.2",
  sizeBase: 0n,
  fill: 0n,
  liquidity: "5",
  eventDelta: 0n,
  active: false,
  side: "BUY",
  nonce: 0,
  calls: [] as { method: string; amount: bigint; args: any[] }[],
  reads: 0,
  quotes: 0,
  failure: "",
  answer: undefined as undefined | ((hash: `0x${string}`) => Promise<void>),
  wallet: undefined as undefined | (() => Promise<void>),
  hash: ("0x" + "1".repeat(64)) as `0x${string}`,
  state: {
    address: "",
    chainId: 125,
    freeCollateral: 0,
    walletBalances: { USDC: "500" },
    positions: [],
    markets: [{ symbol: "ETH", mark_price: 100 }],
    feeTier: { takerBps: 4.5 },
  },
  receipt: undefined as any,
}));
const wad = 10n ** 18n;
vi.mock("./core/perps/config", () => ({
  PERPS_MARKETS: [{ marketId: 1, symbol: "ETH", maxLeverage: 50 }],
  DEFAULT_SLIPPAGE_BPS: 50,
  COLLATERAL_TOKENS: {
    usdc: { decimals: 6, address: sim.owner },
    usdl: { decimals: 6, address: sim.owner },
  },
}));
vi.mock("./core/chain", () => ({ paxeerChain: { id: 125 } }));
vi.mock("./core/feeds", () => ({ MARKET_DATA_URL: "http://localhost" }));
vi.mock("./core/net/fetch", () => ({
  FetchPolicyError: class extends Error {},
  fetchJsonWithPolicy: async () => {
    sim.reads++;
    const level = sim.available === "0" ? [] : [[sim.bookPrice, sim.available]];
    return { success: true, data: { asks: level, bids: level } };
  },
}));
vi.mock("./core/viem/clients", () => ({
  getConnectedAddress: () => sim.owner,
  getPublicClient: () => ({ getTransactionCount: async () => sim.nonce }),
}));
vi.mock("./nativeMetadata", () => ({
  nativeLotSize: () => 10n ** 14n,
  toNativeSymbol: () => "ETH",
  nativeFormLeverage: () => 2,
}));
vi.mock("./runtime", () => ({ getNativeSnapshot: () => sim.state }));
vi.mock("./region", () => ({ assertAvailable: () => {} }));
vi.mock("./marketPause", () => ({
  isLimitReduction: () => false,
  marketPause: () => false,
}));
vi.mock("./hooks/perps/usePortfolioStats", () => ({
  refreshPositions: vi.fn(),
  expectOpenedPosition: vi.fn(),
}));
vi.mock("./hooks/perps/useQuoter", () => ({
  useQuoter: () => ({
    quoteOpenPosition: async () => {
      sim.quotes++;
      return { entryPrice: sim.mark, sizeUsd: 200n * 10n ** 18n };
    },
    quoteMarket: async () => ({
      markPrice: sim.mark,
      maintenanceMarginBps: 100n,
      fundingRate24h: 0n,
    }),
  }),
}));
vi.mock("./hooks/perps/useContract", () => {
  class TransactionRevertedError extends Error {
    name = "TransactionRevertedError";
    constructor(readonly hash: string) {
      super("refused");
    }
  }
  return {
    TransactionRevertedError,
    readContract: async ({ functionName: name }: any) => {
      if (name === "getMarketConfig")
        return { tickSize: 10n ** 16n, lotSize: 10n ** 14n };
      if (name === "getMarkPriceDetails") return [sim.mark, 0n, 0n, true];
      if (name === "getUserPositionIds") return [];
      if (name === "getAccount") return { collateral: 0n };
      throw Error(name);
    },
    waitForTx: async () => {
      if (sim.failure === "reverted")
        throw new TransactionRevertedError(sim.hash);
      if (sim.failure === "receipt") throw Error("lost receipt");
      return sim.receipt;
    },
  };
});

vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({
    getUserOrderIds: async () => [],
    getOrderDetails: async (id: bigint) => ({
      user: sim.owner,
      marketId: 1n,
      isLong: sim.side === "BUY",
      orderId: id,
      sizeBase: sim.sizeBase,
      filledBase: sim.fill,
    }),
    getOrder: async () => [, , , , , , , , , , sim.active],
    cancelOrder: async (id: bigint) => {
      expect(id).toBe(42n);
      sim.active = false;
      return sim.receipt;
    },
  }),
}));
// Independent of the sender: apply the collateral cap, then keeper.sizeOrder.
function chainBase(
  sizeUsd: bigint,
  limit: bigint,
  lot: bigint,
  collateral: bigint,
  leverage: bigint,
) {
  const cap = (collateral * 10n ** 12n * leverage) / wad;
  const dollars = sizeUsd < cap ? sizeUsd : cap;
  const base = ((dollars * wad) / limit / lot) * lot;
  if (!base) throw Error("below one lot");
  return base;
}

function matchOrder(args: any[]) {
  const [marketId, buy, limit, dollars, leverage, , collateral] = args;
  const lot = 10n ** 14n;
  sim.sizeBase = chainBase(dollars, limit, lot, collateral, leverage);
  const price = parseUnits(sim.bookPrice, 18);
  const available = (parseUnits(sim.liquidity, 18) / lot) * lot;
  sim.fill = (buy ? price <= limit : price >= limit)
    ? available < sim.sizeBase
      ? available
      : sim.sizeBase
    : 0n;
  sim.active = sim.fill < sim.sizeBase;
  sim.receipt.logs[0].data = encodeAbiParameters(
    [
      { type: "uint8" },
      { type: "bool" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [0, buy, limit, (sim.sizeBase * limit) / wad],
  );
  if (sim.fill)
    sim.receipt.logs.push({
      address: PRECOMPILES.perps,
      topics: encodeEventTopics({
        abi: PerpsPrecompileABI,
        eventName: "Fill",
        args: { marketId, makerOrderId: 41n, takerOrderId: 42n },
      }),
      data: encodeAbiParameters(
        [
          { type: "address" },
          { type: "address" },
          { type: "bool" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "int256" },
          { type: "uint256" },
        ],
        [
          "0x0000000000000000000000000000000000000002",
          sim.owner,
          buy,
          price,
          ((sim.fill + sim.eventDelta) * price) / wad,
          0n,
          0n,
        ],
      ),
    });
}

async function send(
  method: string,
  amount: bigint,
  opening: any,
  args: any[] = [],
) {
  await opening?.before(sim.owner, method);
  if (sim.failure === "reject")
    throw Object.assign(new Error("User rejected the request."), {
      code: 4001,
    });
  sim.calls.push({ method, amount, args });
  sim.nonce++;
  if (method === "placeLimitOrder") matchOrder(args);
  if (method === "placeOrder") {
    const lot = 10n ** 14n;
    sim.sizeBase = sim.fill =
      ((args[0].quote.sizeUsd * wad) / sim.mark / lot) * lot;
  }
  sim.answer = async (hash) => opening.broadcast(hash);
  await sim.wallet?.();
  if (sim.failure === method) throw Error("wallet closed");
  opening?.broadcast(sim.hash);
  if (method === "approve" && sim.failure === "thinAfterApproval")
    sim.available = "1";
  if (method === "deposit" || method === "approve") opening?.confirmed();
  return sim.hash;
}
vi.mock("./hooks/spot/useSpotApprovals", () => ({
  getAllowance: async () => sim.allowance,
  ensureAllowance: async ({ amount, opening }: any) => {
    if (sim.allowance < amount) {
      await send("approve", amount, opening);
      sim.allowance = amount;
    }
  },
}));
vi.mock("./hooks/perps/regionWrite", () => ({
  writeContract: async (call: any) =>
    send(call.functionName, call.args.at(-1), call.opening, call.args),
}));
vi.mock("./nativeClient", () => ({
  nativeDeposit: async (input: any) => {
    const amount = parseUnits(input.amount, 6);
    if (sim.allowance < amount) {
      await send("approve", amount, input.opening);
      sim.allowance = amount;
    }
    await send("deposit", amount, input.opening);
  },
}));
vi.mock("./hooks/perps/usePosition", () => ({
  usePosition: () => ({
    openPosition: async (input: any, tracker: any) => {
      await send("placeOrder", 0n, tracker, [input]);
      return sim.receipt;
    },
  }),
}));
const locks = new Set<string>();
beforeEach(() => {
  localStorage.clear();
  locks.clear();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (key: string, _: unknown, fn: any) => {
        if (locks.has(key)) return fn(null);
        locks.add(key);
        try {
          return await fn({});
        } finally {
          locks.delete(key);
        }
      },
    },
  });
  Object.assign(sim, {
    side: "BUY",
    calls: [],
    reads: 0,
    quotes: 0,
    nonce: 0,
    mark: 100n * wad,
    available: "5",
    bookPrice: "100.2",
    sizeBase: 0n,
    fill: 0n,
    liquidity: "5",
    eventDelta: 0n,
    active: false,
    allowance: 0n,
    failure: "",
    wallet: undefined,
    answer: undefined,
  });
  Object.assign(sim.state, {
    address: sim.owner,
    chainId: 125,
    freeCollateral: 0,
    walletBalances: { USDC: "500" },
  });
});
const order = {
  symbol: "ETH",
  side: "BUY",
  order_type: "MARKET",
  order_quantity: "2",
  slippage: 0.5,
  leverage: 2,
};
async function review(side = "BUY", leverage = 2, slippage = 0.5) {
  sim.side = side;
  sim.bookPrice = slippage === 0.1 ? "100" : side === "BUY" ? "100.2" : "99.8";
  const candidate = { ...order, side, leverage, slippage };
  sim.receipt = {
    transactionHash: sim.hash,
    blockNumber: 7n,
    logs: [
      {
        address: PRECOMPILES.perps,
        topics: encodeEventTopics({
          abi: PerpsPrecompileABI,
          eventName: "OrderPlaced",
          args: { orderId: 42n, user: sim.owner, marketId: 1n },
        }),
        data: encodeAbiParameters(
          [
            { type: "uint8" },
            { type: "bool" },
            { type: "uint256" },
            { type: "uint256" },
          ],
          [0, side === "BUY", 0n, 200n * wad],
        ),
      },
    ],
  };
  const q = await prepareNativeQuote(candidate, 100, leverage);
  const terms = q.terms;
  return {
    ...candidate,
    native_quote_id: q.id,
    native_agreement: terms
      ? {
          key: q.key,
          source: terms.funding.source as "wallet" | "split",
          price: terms.price.toString(),
          amount: String(terms.funding.depositAmount),
          approval: terms.allowance < terms.funding.depositAmount,
        }
      : undefined,
  };
}
function counts(approvals: number, deposits: number, orders: number) {
  const methods = sim.calls.map((call) => call.method);
  expect([
    methods.filter((x) => x === "approve").length,
    methods.filter((x) => x === "deposit").length,
    methods.filter((x) => x.includes("Order")).length,
  ]).toEqual([approvals, deposits, orders]);
}
for (const side of ["BUY", "SELL"]) {
  it(
    side +
      " with an empty Exchange sends an exact approval and one bounded order",
    async () => {
      const draft = await review(side);
      const receipt = await executeNativeOrder(draft);
      counts(1, 0, 1);
      expect(sim.quotes).toBe(0);
      expect(sim.reads).toBeGreaterThanOrEqual(3);
      const [approval, call] = sim.calls;
      expect(call.method).toBe("placeLimitOrder");
      expect(call.args[2]).toBe(
        parseUnits(side === "BUY" ? "100.5" : "99.5", 18),
      );
      expect(call.args[3]).toBe((side === "BUY" ? 201n : 199n) * wad);
      expect(call.amount).toBe(side === "BUY" ? 101790482n : 101290482n);
      expect(approval.amount).toBe(call.amount);
      expect(call.amount * 10n ** 12n * call.args[4]).toBeGreaterThanOrEqual(
        call.args[3] * wad,
      );
      expect(receipt.data).toMatchObject({
        filled_quantity: "2",
        order_id: "42",
      });
    },
  );
  for (const leverage of [1, 2, 5, 50])
    for (const slippage of [0.1, 0.5, 3])
      it(
        side +
          " " +
          leverage +
          "x " +
          slippage +
          "% exact funding, one micro below and max",
        async () => {
          const plan = planNativeOrder(
            { ...order, side, slippage },
            100,
            leverage,
          );
          const fund = (free: number, wallet = "500") =>
            nativeOrderFunding(plan, free, wallet, leverage, 4.5);
          const bps = BigInt(slippage * 100);
          const expected =
            (200n * 1000000n * (10000n + (side === "BUY" ? bps : 0n))) /
              (10000n * BigInt(leverage)) +
            9n * (10000n + bps) +
            20000n * bps +
            200032n;
          expect(fund(0).requiredAmount).toBe(expected);
          expect(fund(Number(expected) / 1e6).source).toBe("margin");
          expect(fund(Number(expected - 1n) / 1e6).depositAmount).toBe(1n);
          expect(fund(0, formatUnits(expected - 1n, 6)).shortfall).toBe(1n);
          const lot = 10n ** 14n;
          const { maxQty } = nativeOrderCapacity(1, "99", leverage, 4.5, 100, {
            isLong: side === "BUY",
            slippageBps: Number(bps),
            lotSize: lot,
          });
          const capacity = (n: bigint) =>
            nativeOrderFunding(
              planNativeOrder(
                {
                  ...order,
                  side,
                  slippage,
                  order_quantity: formatUnits(
                    parseUnits(String(maxQty), 18) + n,
                    18,
                  ),
                },
                100,
                leverage,
              ),
              1,
              "99",
              leverage,
              4.5,
            );
          expect(capacity(0n).source).not.toBe("insufficient");
          expect(capacity(lot).source).toBe("insufficient");
          sim.allowance = expected;
          sim.state.walletBalances.USDC = formatUnits(expected, 6);
          const draft = await review(side, leverage, slippage);
          expect(draft.native_agreement?.amount).toBe(String(expected));
          const result = await executeNativeOrder(draft);
          counts(0, 0, 1);
          const call = sim.calls[0];
          expect(call.amount).toBe(expected);
          expect(call.args[3]).toBe(2n * call.args[2]);
          expect(sim.sizeBase).toBe(2n * wad);
          expect(result.data).toMatchObject({ filled_quantity: "2" });
        },
      );
}
it("split deposits only the missing amount and sends the full explicit size", async () => {
  sim.state.freeCollateral = 5;
  await executeNativeOrder(await review());
  counts(1, 1, 1);
  expect(sim.calls[1].amount).toBe(96790482n);
  expect(sim.calls[2].method).toBe("placeOrder");
  expect(sim.calls[2].args[0].quote.sizeUsd).toBeGreaterThanOrEqual(200n * wad);
});
it("funded margin keeps the original IOC sender", async () => {
  sim.state.freeCollateral = 200;
  await executeNativeOrder(await review());
  counts(0, 0, 1);
  expect(sim.calls[0].method).toBe("placeOrder");
});
it("requires an explicit agreement even if confirmation is disabled", async () => {
  await expect(
    executeNativeOrder({ ...(await review()), native_agreement: undefined }),
  ).rejects.toThrow();
  counts(0, 0, 0);
});
it("keeps the cap and fixed tick on a tiny move", async () => {
  const draft = await review();
  sim.mark = parseUnits("100.05", 18);
  await executeNativeOrder(draft);
  counts(1, 0, 1);
  expect(sim.calls[1].amount).toBe(101790482n);
  expect(sim.calls[1].args[2]).toBe(parseUnits("100.5", 18));
  expect(sim.calls[1].args[3]).toBe(201n * wad);
});

for (const side of ["BUY", "SELL"]) {
  it(
    side +
      " sizes at the tighter refreshed tick while keeping the reviewed cap",
    async () => {
      const shown = await review(side);
      sim.mark = parseUnits(side === "BUY" ? "99.95" : "100.05", 18);
      const refreshed = await review(side);
      const price = BigInt(refreshed.native_agreement!.price);
      expect(price).not.toBe(BigInt(shown.native_agreement!.price));
      const result = await executeNativeOrder({
        ...refreshed,
        native_agreement: shown.native_agreement,
      });
      counts(1, 0, 1);
      const call = sim.calls[1];
      expect(call.amount).toBe(BigInt(shown.native_agreement!.amount));
      expect(call.args[2]).toBe(price);
      expect(call.args[3]).toBe(2n * price);
      expect(result.data).toMatchObject({ filled_quantity: "2" });
    },
  );
}
for (const reason of [
  "price",
  "book",
  "empty",
  "network",
  "account",
  "reserve",
  "reject",
]) {
  it(reason + " blocks before any transfer", async () => {
    const draft = await review();
    if (reason === "price") sim.mark = 102n * wad;
    if (reason === "book") sim.available = "0.7";
    if (reason === "empty") sim.available = "0";
    if (reason === "network") sim.state.chainId = 1;
    if (reason === "account") sim.state.address = "0x123";
    if (reason === "reserve") sim.state.walletBalances.USDC = "101";
    if (reason === "reject") sim.failure = "reject";
    const result = executeNativeOrder(draft);
    if (reason === "book")
      await expect(result).rejects.toMatchObject({ fillable: "0.7" });
    else await expect(result).rejects.toThrow();
    counts(0, 0, 0);
  });
}
it("ten presses across competing tabs send once", async () => {
  const drafts = await Promise.all(Array.from({ length: 10 }, () => review()));
  const attempts = await Promise.allSettled(
    drafts.map((draft) => executeNativeOrder(draft)),
  );
  expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  counts(1, 0, 1);
});
for (const failure of ["placeLimitOrder", "deposit", "receipt"]) {
  it(
    "reload with lost " + failure + " blocks repeats and reconciles",
    async () => {
      if (failure === "deposit") sim.state.freeCollateral = 1;
      sim.failure = failure;
      sim.allowance = 200000000n;
      await expect(executeNativeOrder(await review())).rejects.toThrow();
      sim.failure = "";
      await expect(executeNativeOrder(await review())).rejects.toThrow();
      counts(0, failure === "deposit" ? 1 : 0, failure === "deposit" ? 0 : 1);
      const state = await recoverOpening(sim.owner);
      if (failure === "receipt") expect(state.results[0].id).toBe("42");
      else {
        expect(state.changed).toContain("nonce");
        expect((await recoverOpening(sim.owner, state)).pending).toBeDefined();
        await sim.answer!(sim.hash);
        await recoverOpening(sim.owner);
      }
      expect(openingState(sim.owner).pending).toBeUndefined();
    },
  );
}
for (const later of ["cancel", "fill"]) {
  it(
    "partial receipt and later " + later + " reconcile by order ID",
    async () => {
      const draft = await review();
      sim.liquidity = "0.5";
      sim.allowance = 200000000n;
      const result = await executeNativeOrder(draft);
      counts(0, 0, 1);
      expect(result.data).toMatchObject({
        filled_quantity: "0.5",
        open_quantity: "1.5",
        order_id: "42",
      });
      expect((await recoverOpening(sim.owner)).results[0].remaining).toBe(
        "1.5",
      );
      if (later === "cancel") await cancelNativeOrder("42");
      else {
        sim.fill = 2n * wad;
        sim.active = false;
      }
      expect((await recoverOpening(sim.owner)).results[0]).toMatchObject({
        remaining: "0",
        filled: later === "cancel" ? "0.5" : "2",
      });
    },
  );
}
it("opening margin refusal recommends a corrective action", () => {
  expect(PRECOMPILE_ERROR_CODES.PerpsInsufficientMargin.message).toMatch(
    /current price.*reduce/i,
  );
});

it("rounds half ticks toward the trader and never widens the reviewed price", async () => {
  sim.mark = parseUnits("100.018", 18);
  for (const side of ["BUY", "SELL"]) {
    const draft = await review(side);
    const limit = BigInt(draft.native_agreement!.price);
    expect(limit % 10n ** 16n).toBe(0n);
    if (side === "BUY")
      expect(limit * 10000n).toBeLessThanOrEqual(sim.mark * 10050n);
    else expect(limit * 10000n).toBeGreaterThanOrEqual(sim.mark * 9950n);
  }
  counts(0, 0, 0);
});

it("a zero fill is an open order with the full amount cancellable", async () => {
  sim.liquidity = "0";
  const result = await executeNativeOrder(await review());
  counts(1, 0, 1);
  expect(result.data).toMatchObject({
    filled_quantity: "0",
    open_quantity: "2",
    order_id: "42",
  });
  await cancelNativeOrder("42");
  expect((await recoverOpening(sim.owner)).results[0]).toMatchObject({
    remaining: "0",
    filled: "0",
  });
});

it("a lost approval response blocks another attempt until the wallet is checked", async () => {
  sim.failure = "approve";
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(1, 0, 0);
  const observed = await recoverOpening(sim.owner);
  expect(observed.changed).toContain("nonce");
  sim.nonce++;
  expect((await recoverOpening(sim.owner, observed)).pending).toBeDefined();
});

it("a changing book after approval blocks the order without a second signature", async () => {
  sim.failure = "thinAfterApproval";
  await expect(executeNativeOrder(await review())).rejects.toMatchObject({
    fillable: "1",
  });
  counts(1, 0, 0);
});

it("a mined refusal releases the durable guard and never retries silently", async () => {
  sim.failure = "reverted";
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(1, 0, 1);
  expect(openingState(sim.owner).pending).toBeUndefined();
  sim.failure = "";
  await executeNativeOrder(await review());
  counts(1, 0, 2);
});

for (const [delta, observed] of [
  [-1n, "1.9999"],
  [1n, "2.0001"],
] as const) {
  it(
    "reports a receipt of " +
      observed +
      " against 2 even if the latest row says 2",
    async () => {
      sim.eventDelta = delta * 10n ** 14n;
      const result = await executeNativeOrder(await review());
      expect(result.data).toMatchObject({
        requested_quantity: "2",
        filled_quantity: observed,
        filled_quantity_known: true,
      });
      expect(openingState(sim.owner).results[0]).toMatchObject({
        requested: "2",
        filled: observed,
      });
    },
  );
}

it("round trips 10,000 funded lots across the tick and lot grid (seed 125)", () => {
  let seed = 125;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  for (let i = 0; i < 10_000; i++) {
    const tick = 10n ** BigInt(17 - (i % 6));
    const lot = 10n ** BigInt(18 - (Math.floor(i / 6) % 6));
    const isLong = Math.floor(i / 36) % 2 === 0;
    const slippageBps = [10, 50, 300][Math.floor(i / 72) % 3];
    const leverage = [1, 2, 5, 50][Math.floor(i / 216) % 4];
    const quantity = lot * BigInt(1 + Math.floor(random() * 1_000_000));
    const mark = parseUnits((10 ** (6 * random())).toFixed(12), 18);
    const limit = fixedLimit(mark, tick, isLong, slippageBps);
    const { sizeUsdAtMark, sizeUsdAtLimit } = marketSizes(
      quantity,
      mark,
      limit,
      lot,
    );
    const funding = nativeOrderFunding(
      {
        type: "MARKET",
        sizeUsd: sizeUsdAtMark,
        sizeUsdAtLimit,
        isLong,
        slippageBps,
      },
      0,
      "10000000000000",
      leverage,
      4.5,
    );
    const amount = funding.depositAmount;
    const lev = BigInt(leverage);
    const risk =
      sizeUsdAtLimit > sizeUsdAtMark ? sizeUsdAtLimit : sizeUsdAtMark;
    const loss = isLong
      ? sizeUsdAtLimit - sizeUsdAtMark
      : sizeUsdAtMark - sizeUsdAtLimit;
    const need =
      risk / lev + (risk * 450n) / 1_000_000n + (loss > 0n ? loss : 0n);
    const reserve = sizeUsdAtMark / 1000n + 32n * 10n ** 12n;
    if (
      amount * 10n ** 12n < need + reserve ||
      funding.executionMinimum * 10n ** 12n < need ||
      amount * 10n ** 12n * lev < sizeUsdAtLimit ||
      ((sizeUsdAtLimit - 1n) * wad) / limit >= quantity ||
      chainBase(sizeUsdAtLimit, limit, lot, amount, lev * wad) !== quantity
    )
      throw Error("Round trip failed at case " + i + ", seed 125");
  }
});

it("rejects sub-lot and unrepresentable quantities and models a binding cap", () => {
  expect(() => chainBase(wad, 100n * wad, wad, 100000000n, wad)).toThrow(
    "below one lot",
  );
  expect(chainBase(200n * wad, 100n * wad, wad, 100000000n, wad)).toBe(wad);
  expect(() => marketSizes(wad + 1n, wad, wad, wad)).toThrow();
  expect(() => marketSizes(1n, wad, 1n, 1n)).toThrow();
  expect(marketSizes(3n, wad, wad + 1n, 1n).sizeUsdAtLimit).toBe(4n);
});

it("refuses a buy whose wallet cap would shrink the agreed quantity", async () => {
  const candidate = { ...order, leverage: 1 };
  const quote = await prepareNativeQuote(candidate, 100, 1);
  await expect(
    executeNativeOrder({
      ...candidate,
      native_quote_id: quote.id,
      native_agreement: {
        source: "wallet",
        key: quote.key,
        amount: "200999999",
        price: String(quote.terms!.price),
        approval: true,
      },
    }),
  ).rejects.toThrow();
  counts(0, 0, 0);
});

const journalKey = "paxeer:pending-transactions:v1:opening:125:" + sim.owner;
const secondHash = ("0x" + "2".repeat(64)) as `0x${string}`;

async function unanswered() {
  sim.allowance = 200000000n;
  sim.failure = "placeLimitOrder";
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  sim.failure = "";
  return sim.answer!;
}

it("a loaded tab cannot acknowledge a lost response or discard the original tab's late hash", async () => {
  const reply = await unanswered();
  vi.resetModules();
  const tab = await import("./nativeOpening");
  const initial = await tab.recoverOpening(sim.owner);
  expect((await tab.recoverOpening(sim.owner, initial)).pending).toBeDefined();
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  await reply(sim.hash);
  expect(tab.openingState(sim.owner).pending?.hash).toBe(sim.hash);
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(0, 0, 1);
  const recovered = await tab.recoverOpening(sim.owner);
  expect(recovered.results[0].hash).toBe(sim.hash);
  expect(recovered.pending).toBeUndefined();
});

it("keeps both late hashes until their individual chain outcomes, including after reload", async () => {
  const reply = await unanswered();
  await reply(sim.hash);
  await reply(secondHash);
  await reply(secondHash);
  vi.resetModules();
  const tab = await import("./nativeOpening");
  expect(tab.openingState(sim.owner).pending?.hash).toBe(sim.hash);
  const first = await tab.recoverOpening(sim.owner);
  expect(first.pending?.hash).toBe(secondHash);
  expect(first.results[0].hash).toBe(sim.hash);
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  await expect(tab.recoverOpening(sim.owner)).rejects.toThrow();
  expect(openingState(sim.owner).pending?.hash).toBe(secondHash);
  sim.receipt.transactionHash = secondHash;
  sim.receipt.logs[0].topics = encodeEventTopics({
    abi: PerpsPrecompileABI,
    eventName: "OrderPlaced",
    args: { orderId: 43n, user: sim.owner, marketId: 1n },
  });
  const last = await recoverOpening(sim.owner);
  expect(last.pending).toBeUndefined();
  expect(last.results.map((result) => result.hash)).toEqual([
    secondHash,
    sim.hash,
  ]);
  counts(0, 0, 1);
});

it("a late second hash arriving after settlement cannot overwrite a newer request", async () => {
  const reply = await unanswered();
  await reply(sim.hash);
  await recoverOpening(sim.owner);
  const newer = await unanswered();
  const request = openingState(sim.owner).pending;
  await reply(secondHash);
  expect(openingState(sim.owner).pending).toEqual(request);
  expect(openingState(sim.owner).queued?.[0].hash).toBe(secondHash);
  await newer(("0x" + "3".repeat(64)) as `0x${string}`);
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(0, 0, 2);
});

it("a late refusal after broadcast leaves the hash for chain recovery", async () => {
  sim.allowance = 200000000n;
  let refuse!: (error: Error) => void;
  let requested!: () => void;
  const sent = new Promise<void>((resolve) => {
    requested = resolve;
  });
  sim.wallet = () =>
    new Promise<void>((_, reject) => {
      refuse = reject;
      requested();
    });
  const result = executeNativeOrder(await review());
  await sent;
  await sim.answer!(sim.hash);
  vi.resetModules();
  const tab = await import("./nativeOpening");
  expect(tab.openingState(sim.owner).pending?.hash).toBe(sim.hash);
  await expect(tab.recoverOpening(sim.owner)).rejects.toThrow();
  refuse(Object.assign(Error("User rejected the request."), { code: 4001 }));
  await expect(result).rejects.toThrow();
  expect(tab.openingState(sim.owner).pending?.hash).toBe(sim.hash);
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(0, 0, 1);
  expect((await tab.recoverOpening(sim.owner)).results[0].id).toBe("42");
});

it("round trips the v1 record through rollback acknowledgement and a late answer", async () => {
  const reply = await unanswered();
  const legacy = JSON.parse(localStorage.getItem(journalKey)!);
  expect(legacy.results).toEqual([]);
  expect(legacy.pending.before.nonce).toBe(0);
  // BASE serializes the whole object again without pending after two checks.
  legacy.pending = undefined;
  legacy.unknownFutureField = { revision: 9 };
  localStorage.setItem(journalKey, JSON.stringify(legacy));
  expect(openingState(sim.owner).pending?.step).toBe("order");
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  await reply(sim.hash);
  expect((await recoverOpening(sim.owner)).results[0].filled).toBe("2");
  expect(
    JSON.parse(localStorage.getItem(journalKey)!).unknownFutureField.revision,
  ).toBe(9);
  counts(0, 0, 1);
});

for (const side of ["BUY", "SELL"]) {
  it(
    side +
      " refuses when the fixed price consumes more than the reserve after approval",
    async () => {
      const draft = await review(side);
      sim.wallet = async () => {
        sim.mark = parseUnits(side === "BUY" ? "99.8" : "100.1", 18);
      };
      await expect(executeNativeOrder(draft)).rejects.toThrow(/review/i);
      counts(1, 0, 0);
    },
  );

  it(
    side + " rejects a wider refresh and prices the call at the shown tick",
    async () => {
      const shown = await review(side);
      sim.mark = parseUnits(side === "BUY" ? "100.05" : "99.95", 18);
      const refreshed = await review(side);
      expect(refreshed.native_agreement!.price).not.toBe(
        shown.native_agreement!.price,
      );
      await executeNativeOrder({
        ...refreshed,
        native_agreement: shown.native_agreement,
      });
      const price = BigInt(shown.native_agreement!.price);
      expect(sim.calls[1].args.slice(2, 4)).toEqual([price, 2n * price]);
      expect(sim.sizeBase).toBe(2n * wad);
    },
  );
}

it("a revert for another hash cannot release the pending order", async () => {
  const reply = await unanswered();
  await reply(secondHash);
  sim.failure = "reverted";
  await expect(recoverOpening(sim.owner)).rejects.toThrow();
  expect(openingState(sim.owner).pending?.hash).toBe(secondHash);
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  counts(0, 0, 1);
});

it("a refused prompt without a broadcast lets the user explicitly try again", async () => {
  sim.failure = "reject";
  await expect(executeNativeOrder(await review())).rejects.toThrow();
  expect(openingState(sim.owner).pending).toBeUndefined();
  counts(0, 0, 0);
  sim.failure = "";
  await executeNativeOrder(await review());
  counts(1, 0, 1);
});
