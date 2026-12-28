import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { encodeErrorResult, toHex } from "viem";

process.env.NEXT_PUBLIC_PAXEER_RPC_URLS =
  "https://first.test,https://second.test";
process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://gateway.test";

const { wagmiConfig } = require("../packages/paxeer-backend/src/core/wagmi");
const {
  withdraw,
} = require("../packages/paxeer-backend/src/hooks/perps/useAccount");
const {
  usePerpsOrders,
} = require("../packages/paxeer-backend/src/hooks/perps/usePerpsOrders");
const {
  PerpsPrecompileABI,
} = require("../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile");
const {
  errorMessageForDisplay,
} = require("../packages/paxeer-backend/src/core/errors/classify");

const account = "0x0000000000000000000000000000000000000001";
const actions = {
  withdraw: () => withdraw(1_000_000n, account),
  cancel: () => usePerpsOrders().cancelOrder(5n),
};

function setup(
  t: TestContext,
  options: {
    delay?: number;
    deadFirst?: boolean;
    refuse?: boolean;
    stale?: boolean;
  } = {},
) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: 1_700_000_000_000,
  });
  // Drain the other pinned responses before the next test installs its clock.
  t.after(async () => {
    await setImmediate();
  });
  const sends: Record<string, string>[] = [];
  const calls: Record<string, string>[] = [];
  const estimates: Record<string, string>[] = [];
  const provider = {
    async request({ method, params }: any) {
      if (method === "eth_chainId") return "0x7d";
      if (method === "eth_accounts") return [account];
      assert.equal(method, "eth_sendTransaction");
      sends.push(params[0]);
      return toHex(sends.length, { size: 32 });
    },
  };
  const connector = {
    uid: "fake",
    getChainId: async () => 125,
    getProvider: async () => provider,
  };
  wagmiConfig.setState({
    status: "connected",
    chainId: 125,
    current: connector.uid,
    connections: new Map([
      [connector.uid, { connector, accounts: [account], chainId: 125 }],
    ]),
  });

  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    const reply = (result: unknown) =>
      Response.json({ jsonrpc: "2.0", id, result });
    const refuse = () =>
      Response.json({
        jsonrpc: "2.0",
        id,
        error: {
          code: 3,
          message: "execution reverted",
          data: encodeErrorResult({
            abi: PerpsPrecompileABI,
            errorName: "PerpsDeadlineExpired",
          }),
        },
      });
    switch (method) {
      case "net_listening":
        return reply(true);
      case "eth_chainId":
        return reply("0x7d");
      case "eth_getBlockByNumber":
        return reply({ baseFeePerGas: "0x0", transactions: [] });
      case "eth_maxPriorityFeePerGas":
        return reply("0x1");
      case "eth_blockNumber":
        return reply("0x1");
      case "eth_getTransactionByHash":
        return reply(null);
      case "eth_getTransactionReceipt":
        return reply({
          transactionHash: params[0],
          status: "0x1",
          blockNumber: "0x1",
          logs: [],
        });
      case "eth_call":
        calls.push(params[0]);
        if (options.refuse && params[1] === "0x1") await setImmediate();
        return options.refuse || (options.stale && params[1] !== "0x1")
          ? refuse()
          : reply("0x");
      case "eth_estimateGas": {
        estimates.push(params[0]);
        if (options.stale && params[1] !== "0x1") return refuse();
        const delay =
          options.deadFirst && estimates.length === 1
            ? Infinity
            : options.delay;
        if (delay)
          await new Promise<void>((resolve, reject) => {
            const timer = Number.isFinite(delay)
              ? setTimeout(resolve, delay)
              : undefined;
            init.signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                reject(init.signal.reason);
              },
              { once: true },
            );
          });
        return reply(toHex(156_716));
      }
      default:
        throw new Error("Unexpected method " + method);
    }
  });
  async function tick(ms: number) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { sends, calls, estimates, tick };
}

for (const [name, press] of Object.entries(actions)) {
  test(
    name + " accepts a 7 s estimate once despite another press",
    async (t) => {
      const { sends, calls, estimates, tick } = setup(t, { delay: 7_000 });
      const first = press();
      await tick(0);
      assert.equal(estimates.length, 1);
      await tick(3_000);
      const again = press();
      await tick(0);
      assert.equal(sends.length, 0);
      await tick(4_000);
      assert.equal(sends.length, 1);
      assert.equal(calls.length, 1);
      await Promise.all([first, again]);
      assert.equal(sends[0].gas, toHex(188_059));
      assert.equal(sends[0].maxFeePerGas, "0xa");
      for (const tx of [...estimates, ...sends]) {
        for (const key of ["from", "to", "data"])
          assert.equal(tx[key], calls[0][key]);
      }
      await tick(15_000);
      assert.equal(sends.length, 1);
    },
  );

  test(name + " uses one fast simulation and estimate", async (t) => {
    const { sends, calls, estimates, tick } = setup(t, { delay: 1_900 });
    const first = press();
    await tick(0);
    await tick(1_900);
    assert.equal(sends.length, 1);
    await first;
    assert.equal(calls.length, 1);
    assert.equal(estimates.length, 1);
  });

  test(name + " gets past a hung estimator at the read timeout", async (t) => {
    const { sends, estimates, tick } = setup(t, { deadFirst: true });
    const first = press();
    await tick(0);
    await tick(3_000);
    assert.equal(sends.length, 1);
    await first;
    assert.equal(estimates.length, 2);
  });
}

test("withdraw keeps the exchange refusal before asking the wallet", async (t) => {
  const { sends, estimates } = setup(t, { refuse: true });
  await assert.rejects(actions.withdraw(), (error) => {
    assert.match(errorMessageForDisplay(error), /transaction deadline passed/i);
    return true;
  });
  assert.equal(sends.length, 0);
  assert.equal(estimates.length, 0);
});

test("a fast pinned estimate cannot overrule a slower simulation refusal", async (t) => {
  const { sends } = setup(t, { refuse: true, stale: true });
  await assert.rejects(actions.cancel(), (error) => {
    assert.match(errorMessageForDisplay(error), /transaction deadline passed/i);
    return true;
  });
  assert.equal(sends.length, 0);
});

test("all estimators share one 15 s deadline and release the pending withdrawal", async (t) => {
  const options = { delay: Infinity };
  const { sends, estimates, tick } = setup(t, options);
  let failed = false;
  const done = assert
    .rejects(actions.withdraw(), /took too long|timed out/i)
    .then(() => {
      failed = true;
    });
  await tick(0);
  await tick(3_000);
  await tick(11_999);
  assert.equal(failed, false);
  await tick(1);
  assert.equal(failed, true);
  await done;
  assert.equal(estimates.length, 2);
  assert.equal(sends.length, 0);
  options.delay = 0;
  await actions.withdraw();
  assert.equal(sends.length, 1);
});

test("a wallet change during estimation cancels the withdrawal", async (t) => {
  const { sends, tick } = setup(t, { delay: 7_000 });
  const done = assert.rejects(actions.withdraw(), /wallet session changed/i);
  await tick(0);
  await tick(3_000);
  wagmiConfig.setState({
    ...wagmiConfig.state,
    status: "disconnected",
    current: null,
    connections: new Map(),
  });
  await tick(4_000);
  await done;
  assert.equal(sends.length, 0);
});

test("a stale cancel can use a 12 s estimate after successful pinned simulation", async (t) => {
  const { sends, estimates, calls, tick } = setup(t, {
    stale: true,
    delay: 12_000,
  });
  const done = actions.cancel();
  await tick(0);
  assert.equal(calls.length, 3);
  assert.equal(estimates.length, 3);
  await tick(12_000);
  assert.equal(sends.length, 1);
  await done;
});
