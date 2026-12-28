import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { encodeErrorResult, toHex } from "viem";
import { errorMessageForDisplay } from "../packages/paxeer-backend/src/core/errors/classify";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";

process.env.NEXT_PUBLIC_PAXEER_RPC_URLS = "https://a.test,https://b.test";
process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://gateway.test";
const perps = require("../packages/paxeer-backend/src/core/perps/calls");
const spot = require("../packages/paxeer-backend/src/core/spot/calls");
const { wagmiConfig } = require("../packages/paxeer-backend/src/core/wagmi");
const {
  withdraw,
} = require("../packages/paxeer-backend/src/hooks/perps/useAccount");
const {
  writeContract,
} = require("../packages/paxeer-backend/src/hooks/perps/useContract");
const account = "0x0000000000000000000000000000000000000001";
const press = () => withdraw(1_000_000n, account);

type Reply =
  | { result: string }
  | { error: { code: number; message: string; data?: string } };
const good = { result: "0x30000" };
const internal = { error: { code: -32603, message: "internal error" } };

function setup(
  t: TestContext,
  estimate: (attempt: number) => Reply | Promise<Reply>,
) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: 1_700_000_000_000,
  });
  const sent: string[] = [];
  const nodes: string[] = [];
  const connector = {
    uid: "fake",
    getChainId: async () => 125,
    getProvider: async () => ({
      async request({ method, params }: any) {
        if (method === "eth_chainId") return "0x7d";
        if (method === "eth_accounts") return [account];
        assert.equal(method, "eth_sendTransaction");
        sent.push(params[0].data);
        return toHex(sent.length, { size: 32 });
      },
    }),
  };
  wagmiConfig.setState({
    status: "connected",
    chainId: 125,
    current: connector.uid,
    connections: new Map([
      [connector.uid, { connector, accounts: [account], chainId: 125 }],
    ]),
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    if (method === "eth_estimateGas") {
      const reply = await estimate(nodes.push(String(url)));
      return Response.json({ jsonrpc: "2.0", id, ...reply });
    }
    const replies: Record<string, unknown> = {
      net_listening: true,
      eth_chainId: "0x7d",
      eth_call: toHex(1, { size: 32 }),
      eth_getBlockByNumber: { baseFeePerGas: "0x0", transactions: [] },
      eth_maxPriorityFeePerGas: "0x1",
      eth_blockNumber: "0x1",
      eth_getTransactionByHash: null,
      eth_getTransactionReceipt: {
        transactionHash: params?.[0],
        status: "0x1",
        blockNumber: "0x1",
        logs: [],
      },
    };
    assert.ok(Object.hasOwn(replies, method), method);
    return Response.json({ jsonrpc: "2.0", id, result: replies[method] });
  });
  async function tick(ms: number) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { nodes, sent, tick };
}

for (const error of [
  { code: -32603, message: "requested height 42 not yet available" },
  internal.error,
  { code: 3, message: "execution reverted", data: "0xdeadbeef" },
]) {
  test(
    "withdraw keeps the 7 s estimate despite " + error.message,
    async (t) => {
      const { nodes, sent, tick } = setup(t, (n) =>
        n === 1
          ? new Promise((resolve) => setTimeout(() => resolve(good), 7000))
          : { error },
      );
      const result = press().catch((e: unknown) => e);
      await tick(0);
      await tick(2999);
      assert.equal(nodes.length, 1);
      await tick(1);
      assert.equal(new Set(nodes).size, 2);
      assert.equal(sent.length, 0);
      await tick(4000);
      assert.equal((await result).status, "success");
      assert.equal(sent.length, 1);
    },
  );
}

test("a decoded estimate revert ends the race before the wallet", async (t) => {
  const { sent, tick } = setup(t, (n) =>
    n === 1
      ? new Promise(() => {})
      : {
          error: {
            code: 3,
            message: "execution reverted",
            data: encodeErrorResult({
              abi: PerpsPrecompileABI,
              errorName: "PerpsDeadlineExpired",
            }),
          },
        },
  );
  const result = assert.rejects(press(), (e) => {
    assert.match(errorMessageForDisplay(e), /transaction deadline passed/i);
    return true;
  });
  await tick(0);
  await tick(3000);
  await result;
  assert.equal(sent.length, 0);
});

for (const hung of [false, true]) {
  test(
    "withdraw can retry immediately after " +
      (hung ? "15 s" : "all estimators fail"),
    async (t) => {
      const { sent, nodes, tick } = setup(t, (n) =>
        n > 2 ? good : hung ? new Promise(() => {}) : internal,
      );
      const result = press().catch((e: unknown) => e);
      await tick(0);
      if (hung) {
        await tick(3000);
        await tick(12000);
      }
      assert.match(errorMessageForDisplay(await result), /nothing was sent/);
      assert.equal(nodes.length, 2);
      assert.equal(sent.length, 0);
      await press();
      assert.equal(sent.length, 1);
    },
  );
}

const open = {
  marketId: 1n,
  isLong: true,
  collateralAmount: 1000000n,
  leverage: 10n ** 18n,
  quote: { sizeUsd: 10n ** 18n, entryPrice: 10n ** 18n },
};
const limit = {
  stablecoin: account,
  token: "0x0000000000000000000000000000000000000002",
  amount: 1n,
  targetPrice: 1n,
  expiresAt: 2_000_000_000n,
} as const;

for (const [call, count] of [
  [perps.buildOpenPosition(open), 2],
  [
    {
      address: perps.buildOpenPosition(open).address,
      abi: PerpsPrecompileABI,
      functionName: "openPosition",
      args: [1n, account, open.collateralAmount, open.leverage, true],
    },
    2,
  ],
  [spot.buildPlaceLimitBuy(limit), 2],
  [spot.buildPlaceLimitSell(limit), 2],
  [spot.buildPlaceStopLoss({ ...limit, tokenAmount: 1n, triggerPrice: 1n }), 2],
  [perps.buildOpenPosition({ ...open, reduceOnly: true }), 1],
  [
    perps.buildClosePosition({
      positionId: 1n,
      isLong: true,
      exitPrice: 10n ** 18n,
    }),
    1,
  ],
  [
    perps.buildSetPositionTpSl({
      positionId: 1n,
      isLong: true,
      takeProfitPrice: 1n,
      stopLossPrice: 0n,
    }),
    1,
  ],
  [perps.buildCancelOrder(1n), 1],
  [spot.buildCancelLimitOrder(1n), 1],
  [perps.buildWithdraw(1n), 1],
] as const) {
  test(
    "two pending " +
      call.functionName +
      " calls ask the wallet " +
      count +
      " time(s)",
    async (t) => {
      const { sent, nodes } = setup(t, () => good);
      const hashes = await Promise.all([
        writeContract(call),
        writeContract(call),
      ]);
      assert.equal(nodes.length, count);
      assert.equal(sent.length, count);
      assert.equal(new Set(hashes).size, count);
    },
  );
}
