import { expect, test, vi } from "vitest";
import { createPaxeerEIP1193Provider } from "./eip1193";
import type { PaxeerWallet, TxRequest } from "./sdk";

const address = "0x1111111111111111111111111111111111111111";
const hash = "0x" + "1".repeat(64);

test("fee samples refresh concurrently without delaying sends or using expired values", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  const sent: TxRequest[] = [];
  const reads: { method: string; params: unknown; reply: (result: unknown) => void }[] = [];
  const provider = createPaxeerEIP1193Provider({
    chainId: 125,
    rpcUrl: "/rpc",
    wallet: {
      onAuthStateChange: () => () => {},
      getSession: async () => ({ user: { id: "fixture" }, access_token: "fixture" }),
      getWallet: async () => ({ wallet: { address, chain_id: 125 }, chain: { id: 125 } }),
      sendTransaction: async (tx: TxRequest) => {
        sent.push(tx);
        return {
          address, chain_id: 125, tx_hash: hash,
          receipt: { txHash: hash, rung: "committed" },
        };
      },
    } as unknown as PaxeerWallet,
    fetchImpl: (_, init) => new Promise((resolve) => {
      const { method, params } = JSON.parse(String(init?.body));
      reads.push({ method, params, reply: (result) => resolve(Response.json({ result })) });
    }),
  });
  async function send(fields = {}) {
    await provider.request({ method: "eth_sendTransaction", params: [{ to: address, ...fields }] });
    return sent.at(-1)!;
  }
  try {
    await provider.request({ method: "eth_requestAccounts" });
    expect(reads.map(({ method, params }) => [method, params])).toEqual([
      ["eth_getBlockByNumber", ["latest", false]],
      ["eth_maxPriorityFeePerGas", []],
    ]);
    expect((await send()).maxFeePerGas).toBeUndefined();
    expect(reads).toHaveLength(2);
    reads[0].reply({ baseFeePerGas: "0x67" });
    reads[1].reply("0x7");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const fees = { maxFeePerGas: 130n, maxPriorityFeePerGas: 7n };
    clock.mockReturnValue(12_000);
    expect(await send()).toMatchObject(fees);
    expect(await send({ maxFeePerGas: 200n, maxPriorityFeePerGas: 2n }))
      .toMatchObject({ maxFeePerGas: 200n, maxPriorityFeePerGas: 2n });
    expect(reads).toHaveLength(2);
    clock.mockReturnValue(12_001);
    expect(await send()).toMatchObject(fees);
    expect(reads).toHaveLength(4);
    reads[2].reply({ baseFeePerGas: "0x1" });
    reads[3].reply("bad");
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock.mockReturnValue(29_999);
    expect(await send()).toMatchObject(fees);
    clock.mockReturnValue(30_000);
    const expired = await send();
    expect(expired.maxFeePerGas).toBeUndefined();
    expect(expired.maxPriorityFeePerGas).toBeUndefined();
    expect(reads).toHaveLength(6);
    reads[4].reply({ baseFeePerGas: "0xa" });
    reads[5].reply("0x0");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await send()).toMatchObject({ maxFeePerGas: 12n, maxPriorityFeePerGas: 0n });
  } finally {
    provider.destroy();
    clock.mockRestore();
  }
});
