import { describe, expect, it, vi } from "vitest";
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  toHex,
} from "viem";
import { paxeerChain } from "../packages/paxeer-backend/src/core/chain";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import { PRECOMPILES } from "../packages/paxeer-backend/src/core/network/precompiles";

const H = vi.hoisted(() => ({
  client: null as any,
  refuse: false,
  sent: [] as any[],
  snapshot: {
    address: "0x1111111111111111111111111111111111111111",
    chainId: 125,
    markets: [{ symbol: "ETH", mark_price: 3_000 }],
    positions: [],
    freeCollateral: 100,
    walletBalances: { USDC: "100" },
    feeTier: { takerBps: 4.5 },
  },
}));

vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({
  getPublicClient: () => H.client,
  getPreflightEndpointClients: () => [H.client],
  getEndpointClients: () => [H.client],
  getConnectedAddress: () => "0x1111111111111111111111111111111111111111",
  getWalletClient: vi.fn(async () => ({
    account: { address: "0x1111111111111111111111111111111111111111" },
    writeContract: vi.fn(async (call: any) => {
      H.sent.push(call);
      return toHex(1n, { size: 32 });
    }),
  })),
  getSubmissionClient: () => H.client,
}));

vi.mock("../packages/paxeer-backend/src/runtime", () => ({
  getNativeSnapshot: () => H.snapshot,
}));
// The account helper's barrel reaches an embedded-wallet TSX file that this
// sparse Vitest transform cannot parse. Its allowance is irrelevant here.
vi.mock("../packages/paxeer-backend/src/hooks/perps/useAccount", () => ({
  getAllowance: vi.fn(async () => 0n),
}));

const wad = 10n ** 18n;
const position = [
  "0x1111111111111111111111111111111111111111",
  1n,
  true,
  30n * wad,
  10n * wad,
  "0x2222222222222222222222222222222222222222",
  10_000_000n,
  3_000n * wad,
  1n,
  true,
] as const;

function refusal(errorName: "PerpsSlippageExceeded") {
  return Object.assign(new Error("execution reverted"), {
    data: encodeErrorResult({ abi: PerpsPrecompileABI, errorName }),
  });
}

H.client = createPublicClient({
  chain: paxeerChain,
  transport: custom({
    request: async ({ method, params }: any) => {
      if (method === "eth_chainId") return toHex(125);
      if (method === "eth_blockNumber") return "0x1";
      if (method === "eth_gasPrice" || method === "eth_maxPriorityFeePerGas")
        return "0xa";
      if (method === "eth_getTransactionReceipt")
        return {
          transactionHash: params[0],
          blockNumber: "0x1",
          status: "0x1",
          logs: [],
        };
      if (method === "eth_call") {
        const call = decodeFunctionData({
          abi: PerpsPrecompileABI,
          data: params[0].data,
        });
        if (call.functionName === "getPosition")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "getPosition",
            result: position,
          });
        if (call.functionName === "quoteOpenPosition" && H.refuse)
          throw refusal("PerpsSlippageExceeded");
        if (call.functionName === "quoteOpenPosition")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "quoteOpenPosition",
            result: [
              3_000n * wad,
              30n * wad,
              10n * wad,
              3n * wad,
              0n,
              0n,
              0n,
              2_000n * wad,
              0n,
              500n,
            ],
          });
        if (call.functionName === "quoteClosePosition" && H.refuse)
          throw refusal("PerpsSlippageExceeded");
        if (call.functionName === "quoteClosePosition")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "quoteClosePosition",
            result: [3_000n * wad, 0n, 0n, 0n, 0n, 0n, 0n],
          });
        if (call.functionName === "quoteMarket")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "quoteMarket",
            result: [
              3_000n * wad,
              3_000n * wad,
              3_000n * wad,
              0n,
              0n,
              0n,
              0n,
              20n * wad,
              500n,
              true,
              false,
            ],
          });
        if (call.functionName === "getMarketConfig")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "getMarketConfig",
            result: {
              marketId: 1n,
              symbol: "ETH",
              name: "ETH",
              oracleSymbol: "ETH",
              szDecimals: 18,
              pxDecimals: 18,
              tickSize: 1n,
              lotSize: 1n,
              maxLeverage: 20n,
              tierClass: 0,
              impactNotionalUsd: 0n,
              oiCapUsd: 0n,
              fundingCapPpmPerHour: 0n,
              enabled: true,
              listedAt: 1n,
            },
          });
        if (call.functionName === "getMarginTiers")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "getMarginTiers",
            result: [
              [
                {
                  lowerBoundUsd: 0n,
                  maxLeverage: 20n * wad,
                  maintenanceBps: 500n,
                  deductionUsd: 0n,
                },
              ],
            ],
          });
        if (call.functionName === "getMarkPriceDetails")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "getMarkPriceDetails",
            result: [3_000n * wad, 3_000n * wad, 3_000n * wad, true],
          });
        if (call.functionName === "placeOrder")
          return encodeFunctionResult({
            abi: PerpsPrecompileABI,
            functionName: "placeOrder",
            result: 1n,
          });
        return "0x";
      }
      if (method === "eth_estimateGas") return "0x5208";
      throw new Error(`unexpected rpc method ${method}`);
    },
  }),
});

const { usePosition } =
  await import("../packages/paxeer-backend/src/hooks/perps/usePosition");
const { prepareNativeQuote, submitNativeOrder } =
  await import("../packages/paxeer-backend/src/nativeTrading");

describe("native market bounds sent through real contract modules", () => {
  it("sends the quoted close price unchanged", async () => {
    H.refuse = false;
    H.sent.length = 0;
    await usePosition().closePosition(9n);
    const call = H.sent.at(-1);
    expect(call.functionName).toBe("closePositionWithParams");
    expect(call.args[0]).toBe(9n);
    expect(call.args[2]).toBe(2_985n * wad);
  });

  it("uses the mark and one trader bound after a slippage refusal", async () => {
    H.refuse = true;
    H.sent.length = 0;
    await usePosition().closePosition(9n, 300);
    const call = H.sent.at(-1);
    expect(call.functionName).toBe("closePositionWithParams");
    expect(call.args[2]).toBe(2_910n * wad);
    expect(call.args[0]).toBe(9n);
  });

  it.each([
    ["BUY", 0.1, 3_003n * wad],
    ["SELL", 3, 2_910n * wad],
  ])(
    "sends a real bounded market call for %s",
    async (side, slippage, expected) => {
      H.refuse = true;
      H.sent.length = 0;
      const order = {
        symbol: "PERP_ETH_USDC",
        side,
        order_type: "MARKET",
        order_quantity: "10",
        slippage,
      } as const;
      const quote = await prepareNativeQuote(order, 3_000, 3);
      await submitNativeOrder({ ...order, native_quote_id: quote.id });
      const call = H.sent.at(-1);
      expect(call.functionName).toBe("placeOrder");
      expect(call.args[0].acceptablePrice).toBe(expected);
    },
  );
});
