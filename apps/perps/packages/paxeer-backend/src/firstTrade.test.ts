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
import { PRECOMPILES } from "./core/network/precompiles";
import { PRECOMPILE_ERROR_CODES } from "./core/errors/classify";

const sim = vi.hoisted(() => ({
  owner: "0x0000000000000000000000000000000000000001" as const,
  mark: 100n * 10n ** 18n,
  allowance: 0n,
  available: "5",
  fill: 2n * 10n ** 18n,
  active: false,
  side: "BUY",
  nonce: 0,
  calls: [] as { method: string; amount: bigint; args: any[] }[],
  reads: 0,
  quotes: 0,
  failure: "",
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
  fetchJsonWithPolicy: async () => {
    sim.reads++;
    const level =
      sim.available === "0"
        ? []
        : [[sim.side === "BUY" ? "100.2" : "99.8", sim.available]];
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
vi.mock("./hooks/perps/useContract", () => ({
  TransactionRevertedError: class extends Error {},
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
      throw Object.assign(new Error("refused"), {
        name: "TransactionRevertedError",
      });
    if (sim.failure === "receipt") throw Error("lost receipt");
    return sim.receipt;
  },
}));

vi.mock("./hooks/perps/usePerpsOrders", () => ({
  usePerpsOrders: () => ({
    getUserOrderIds: async () => [],
    getOrderDetails: async (id: bigint) => ({
      user: sim.owner,
      marketId: 1n,
      isLong: sim.side === "BUY",
      orderId: id,
      sizeBase: 2n * 10n ** 18n,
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
    fill: 2n * wad,
    active: false,
    allowance: 0n,
    failure: "",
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
async function review(side = "BUY") {
  sim.side = side;
  const candidate = { ...order, side };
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
  const q = await prepareNativeQuote(candidate, 100, 2);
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
      expect(call.args[3]).toBe(200n * wad);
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
        () => {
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
});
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
        await recoverOpening(sim.owner, state);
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
      sim.fill = wad / 2n;
      sim.active = true;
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
  sim.fill = 0n;
  sim.active = true;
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
