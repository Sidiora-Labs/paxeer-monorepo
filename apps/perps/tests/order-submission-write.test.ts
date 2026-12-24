import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpRequestError, TimeoutError, UserRejectedRequestError } from "viem";
import { paxeerChain } from "../packages/paxeer-backend/src/core/chain";
import { buildPaxeerSubmissionTransport } from "../packages/paxeer-backend/src/core/rpc";

const wallet = {
  account: { address: "0x0000000000000000000000000000000000000001" as const },
  writeContract: vi.fn(),
};
const publicClient = {
  simulateContract: vi.fn(),
  estimateContractGas: vi.fn(),
  estimateFeesPerGas: vi.fn(),
  getBlockNumber: vi.fn(),
};

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getWalletClient: vi.fn(async () => wallet),
  getSubmissionClient: vi.fn(() => publicClient),
  getEndpointClients: vi.fn(() => [publicClient]),
  getPreflightEndpointClients: vi.fn(() => [publicClient]),
  getPublicClient: vi.fn(() => publicClient),
}));

const { writeContract } =
  await import("../packages/paxeer-backend/src/hooks/perps/useContract");

const params = {
  address: "0x0000000000000000000000000000000000000002" as const,
  abi: [],
  functionName: "placeOrder",
  args: [123n, 456n],
};

describe("writeContract submission guarantees", () => {
  beforeEach(() => {
    wallet.writeContract.mockReset();
    publicClient.simulateContract.mockReset();
    publicClient.estimateContractGas.mockReset();
    publicClient.estimateFeesPerGas.mockReset();
    publicClient.getBlockNumber.mockReset();
    publicClient.getBlockNumber.mockResolvedValue(100n);
  });

  it("uses the 10 wei floor when fee estimation fails and sends once", async () => {
    publicClient.simulateContract.mockResolvedValue({});
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockRejectedValue(
      new Error("fee node down"),
    );
    wallet.writeContract.mockResolvedValue(
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    );

    await writeContract(params);

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(wallet.writeContract.mock.calls[0][0]).toMatchObject({
      args: params.args,
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });
  });

  it("does not convert contract refusal or insufficient funds into a network error", async () => {
    publicClient.simulateContract.mockRejectedValue(
      Object.assign(new Error("insufficient funds for gas"), {
        name: "InsufficientFundsError",
      }),
    );
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });

    await expect(writeContract(params)).rejects.toMatchObject({
      name: "InsufficientFundsError",
    });
    expect(wallet.writeContract).toHaveBeenCalledTimes(0);
  });

  it("wraps only a known transport timeout in preflight", async () => {
    publicClient.simulateContract.mockRejectedValue(
      new TimeoutError({ body: {}, url: "https://rpc.invalid" }),
    );
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });

    await expect(writeContract(params)).rejects.toMatchObject({
      name: "SubmissionPreflightError",
    });
    expect(wallet.writeContract).toHaveBeenCalledTimes(0);
  });

  it("keeps HTTP 400 and decoded application errors unchanged", async () => {
    const refusal = new HttpRequestError({
      body: {},
      status: 400,
      url: "https://rpc.invalid",
    });
    publicClient.simulateContract.mockRejectedValue(refusal);
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });

    await expect(writeContract(params)).rejects.toBe(refusal);
  });

  it("wraps a wallet timeout after the wallet was asked and never retries it", async () => {
    publicClient.simulateContract.mockResolvedValue({});
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });
    wallet.writeContract.mockRejectedValue(
      new TimeoutError({ body: {}, url: "https://wallet.invalid" }),
    );

    await expect(writeContract(params)).rejects.toMatchObject({
      name: "WalletSendTimeoutError",
    });
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  });

  it("passes a user-closes-wallet refusal through unchanged", async () => {
    publicClient.simulateContract.mockResolvedValue({});
    publicClient.estimateContractGas.mockResolvedValue(100n);
    publicClient.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });
    const rejected = new UserRejectedRequestError({});
    wallet.writeContract.mockRejectedValue(rejected);

    await expect(writeContract(params)).rejects.toBe(rejected);
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  });

  it("falls from a timed-out endpoint to the next endpoint exactly once", async () => {
    const oldUrls = process.env.NEXT_PUBLIC_PAXEER_RPC_URLS;
    const oldFetch = globalThis.fetch;
    process.env.NEXT_PUBLIC_PAXEER_RPC_URLS =
      "https://rpc-one.test,https://rpc-two.test,https://rpc-three.test";
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body =
        init?.body ??
        (input instanceof Request ? await input.clone().text() : "");
      if (String(body).includes("eth_chainId")) calls.push(url);
      if (url.includes("rpc-one")) throw new Error("connection lost");
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x7d" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const transport = buildPaxeerSubmissionTransport();
      const client = transport({ chain: paxeerChain });
      await expect(client.request({ method: "eth_chainId" })).resolves.toBe(
        "0x7d",
      );
      expect(calls).toHaveLength(2);
    } finally {
      globalThis.fetch = oldFetch;
      process.env.NEXT_PUBLIC_PAXEER_RPC_URLS = oldUrls;
    }
  });

  it("stops after all three transport endpoints fail", async () => {
    const oldUrls = process.env.NEXT_PUBLIC_PAXEER_RPC_URLS;
    const oldFetch = globalThis.fetch;
    process.env.NEXT_PUBLIC_PAXEER_RPC_URLS =
      "https://rpc-one.test,https://rpc-two.test,https://rpc-three.test";
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const body =
        init?.body ??
        (input instanceof Request ? await input.clone().text() : "");
      if (String(body).includes("eth_chainId")) calls.push(String(input));
      throw new Error("connection lost");
    }) as typeof fetch;
    try {
      const transport = buildPaxeerSubmissionTransport();
      const client = transport({ chain: paxeerChain });
      await expect(client.request({ method: "eth_chainId" })).rejects.toThrow();
      expect(calls).toHaveLength(3);
    } finally {
      globalThis.fetch = oldFetch;
      process.env.NEXT_PUBLIC_PAXEER_RPC_URLS = oldUrls;
    }
  });
});
