import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublicClient,
  custom,
  encodeErrorResult,
  RpcRequestError,
  TimeoutError,
} from "viem";
import { paxeerChain } from "../packages/paxeer-backend/src/core/chain";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";

const wallet = {
  account: { address: "0x0000000000000000000000000000000000000001" as const },
  writeContract: vi.fn(),
};

const params = {
  address: "0x0000000000000000000000000000000000001015" as const,
  abi: PerpsPrecompileABI,
  functionName: "closePosition" as const,
  args: [1n] as const,
};

function rpcError(message: string, data?: string): RpcRequestError {
  const error = { code: -32000, message, ...(data ? { data } : {}) };
  return new RpcRequestError({
    body: { error },
    error,
    url: "https://rpc.test",
  });
}

function client(
  request: (method: string, params?: readonly unknown[]) => unknown,
) {
  return createPublicClient({
    chain: paxeerChain,
    transport: custom({
      request: ({ method, params }) => request(method, params),
    }),
  });
}

const { writeContract, recordObservedBlock } =
  await import("../packages/paxeer-backend/src/hooks/perps/useContract");

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getWalletClient: vi.fn(async () => wallet),
  getSubmissionClient: vi.fn(),
  getEndpointClients: vi.fn(),
  getPreflightEndpointClients: vi.fn(),
  getPublicClient: vi.fn(),
}));

const clients =
  await import("@paxeer-network/paxeer-backend/core/viem/clients");

describe("writeContract pinned recheck", () => {
  beforeEach(() => {
    wallet.writeContract.mockReset();
    wallet.writeContract.mockResolvedValue(
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    );
    vi.mocked(clients.getSubmissionClient).mockReset();
    vi.mocked(clients.getEndpointClients).mockReset();
    vi.mocked(clients.getPreflightEndpointClients).mockReset();
  });

  it("rechecks a stale position at the newest shared head and sends once", async () => {
    const unknown = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownPosition",
    });
    const first = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x64";
      if (method === "eth_call" || method === "eth_estimateGas") {
        if (callParams?.[1] === "0x65")
          throw rpcError(
            "requested height 101 is not yet available; safe latest is 100: block height not yet available",
          );
        throw rpcError("execution reverted", unknown);
      }
      throw rpcError("unsupported");
    });
    const second = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x65";
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x5208";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(first as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      first,
      second,
    ] as never);

    await writeContract(params);

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(wallet.writeContract.mock.calls[0][0].gas).toBe(25_200n);
  });

  it("keeps the first good estimate when only simulation was stale", async () => {
    let pinnedCalls = 0;
    const stale = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x70";
      if (method === "eth_call") {
        if (callParams?.[1] !== "0x70")
          throw rpcError(
            "execution reverted",
            encodeErrorResult({
              abi: PerpsPrecompileABI,
              errorName: "PerpsUnknownPosition",
            }),
          );
        if (callParams?.[1] === "0x70" && pinnedCalls++ === 0)
          throw rpcError(
            "requested height 112 is not yet available; safe latest is 111: block height not yet available",
          );
        return "0x";
      }
      if (method === "eth_estimateGas") return "0x5208";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(stale as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      stale,
    ] as never);

    await writeContract(params);

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(wallet.writeContract.mock.calls[0][0].gas).toBe(25_200n);
    expect(pinnedCalls).toBeGreaterThan(1);
  });

  it("uses the pinned refusal instead of a stale first estimate", async () => {
    const refusal = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsMinOrderValue",
    });
    const stale = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x71";
      if (method === "eth_call") {
        if (callParams?.[1] === "0x71")
          throw rpcError(
            "requested height 113 is not yet available; safe latest is 112: block height not yet available",
          );
        throw rpcError("execution reverted", refusal);
      }
      if (method === "eth_estimateGas") return "0x5208";
      throw rpcError("unsupported");
    });
    const fresh = client((method) => {
      if (method === "eth_blockNumber") return "0x71";
      if (method === "eth_call") throw rpcError("execution reverted", refusal);
      if (method === "eth_estimateGas") return "0x5208";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(stale as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      stale,
      fresh,
    ] as never);

    await expect(writeContract(params)).rejects.toThrow(/PerpsMinOrderValue/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it("ignores a data-less RPC error when another endpoint simulates cleanly", async () => {
    const submission = {
      simulateContract: vi.fn().mockRejectedValue(new Error("internal error")),
      estimateContractGas: vi.fn().mockResolvedValue(21_000n),
      estimateFeesPerGas: vi.fn().mockResolvedValue({
        maxFeePerGas: 10n,
        maxPriorityFeePerGas: 10n,
      }),
    };
    const failed = {
      getBlockNumber: vi.fn().mockResolvedValue(120n),
      simulateContract: vi.fn().mockRejectedValue(new Error("rate limited")),
      estimateContractGas: vi.fn(),
    };
    const good = {
      getBlockNumber: vi.fn().mockResolvedValue(120n),
      simulateContract: vi.fn().mockResolvedValue({}),
      estimateContractGas: vi.fn(),
    };
    vi.mocked(clients.getSubmissionClient).mockReturnValue(submission as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      failed,
      good,
    ] as never);

    await writeContract(params);

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(good.simulateContract).toHaveBeenCalledWith(
      expect.objectContaining({ blockNumber: 120n }),
    );
  });

  it("keeps a real refusal at the newest height and never asks the wallet", async () => {
    const refusal = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsMinOrderValue",
    });
    const rejecting = client((method) => {
      if (method === "eth_blockNumber") return "0x65";
      if (method === "eth_call" || method === "eth_estimateGas")
        throw rpcError("execution reverted", refusal);
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(rejecting as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      rejecting,
    ] as never);

    await expect(writeContract(params)).rejects.toThrow(/PerpsMinOrderValue/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it("keeps a real unknown-order refusal at the newest height", async () => {
    const refusal = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownOrder",
    });
    const rejecting = client((method) => {
      if (method === "eth_blockNumber") return "0x66";
      if (method === "eth_call" || method === "eth_estimateGas")
        throw rpcError("execution reverted", refusal);
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(rejecting as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      rejecting,
    ] as never);

    await expect(
      writeContract({ ...params, functionName: "cancelOrder", args: [8n] }),
    ).rejects.toThrow(/PerpsUnknownOrder/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it("rechecks a stale cancel order and sends exactly once", async () => {
    const unknown = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownOrder",
    });
    const stale = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x20";
      if (method === "eth_call" || method === "eth_estimateGas") {
        if (callParams?.[1] === "0x21")
          throw rpcError(
            "requested height 33 is not yet available; safe latest is 32: block height not yet available",
          );
        throw rpcError("execution reverted", unknown);
      }
      throw rpcError("unsupported");
    });
    const fresh = client((method) => {
      if (method === "eth_blockNumber") return "0x21";
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x7530";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(stale as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      stale,
      fresh,
    ] as never);

    await writeContract({
      ...params,
      functionName: "cancelOrder",
      args: [7n],
    });

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(wallet.writeContract.mock.calls[0][0].gas).toBe(36_000n);
  });

  it("uses a receipt block above endpoint heads instead of trusting an old revert", async () => {
    recordObservedBlock(500n);
    const unknown = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownPosition",
    });
    const stale = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x1f4";
      if (method === "eth_call" || method === "eth_estimateGas") {
        if (callParams?.[1] === "0x1f4")
          return method === "eth_call" ? "0x" : "0x5208";
        throw rpcError("execution reverted", unknown);
      }
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(stale as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      stale,
    ] as never);

    await writeContract(params);
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  });

  it("returns a preflight error when every endpoint stays behind", async () => {
    recordObservedBlock(65n);
    const unknown = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownPosition",
    });
    const behind = client((method, callParams) => {
      if (method === "eth_blockNumber") return "0x40";
      if (method === "eth_call" || method === "eth_estimateGas") {
        if (callParams?.[1] !== "0x40")
          throw rpcError(
            "requested height 65 is not yet available; safe latest is 64: block height not yet available",
          );
        throw rpcError("execution reverted", unknown);
      }
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(behind as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      behind,
    ] as never);
    const started = Date.now();

    let error: unknown;
    try {
      await writeContract(params);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ name: "SubmissionPreflightError" });
    const { classifyError } =
      await import("../packages/paxeer-backend/src/core/errors/classify");
    expect(classifyError(error).message).toMatch(/nothing was sent/i);

    expect(Date.now() - started).toBeLessThan(5_000);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it("does not query endpoint clients on a successful normal preflight", async () => {
    const fresh = client((method) => {
      if (method === "eth_blockNumber") return "0x50";
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x5208";
      if (method === "eth_maxPriorityFeePerGas") return "0xa";
      if (method === "eth_feeHistory")
        return {
          baseFeePerGas: ["0xa"],
          gasUsedRatio: [0],
          oldestBlock: "0x50",
        };
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(fresh as never);
    vi.mocked(clients.getPreflightEndpointClients).mockImplementation(() => {
      throw new Error("endpoint clients must not be queried on fast path");
    });

    await writeContract(params);
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  });

  it("uses the pinned estimate when stale simulation and the first estimate both fail", async () => {
    const staleSimulation = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsUnknownPosition",
    });
    const initial = client((method) => {
      if (method === "eth_blockNumber") return "0x90";
      if (method === "eth_call")
        throw rpcError("execution reverted", staleSimulation);
      if (method === "eth_estimateGas")
        throw new TimeoutError({ body: {}, url: "https://rpc.test" });
      throw rpcError("unsupported");
    });
    const fresh = client((method) => {
      if (method === "eth_blockNumber") return "0x91";
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x7000";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(initial as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      fresh,
    ] as never);

    await writeContract(params);

    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
    expect(wallet.writeContract.mock.calls[0][0].gas).toBe(34_406n);
  });

  it("keeps an undecoded pinned execution revert as the contract refusal", async () => {
    const initial = client((method) => {
      if (method === "eth_blockNumber") return "0xa0";
      if (method === "eth_call") throw rpcError("execution reverted");
      if (method === "eth_estimateGas")
        throw new TimeoutError({ body: {}, url: "https://rpc.test" });
      throw rpcError("unsupported");
    });
    const pinned = client((method) => {
      if (method === "eth_blockNumber") return "0xa1";
      if (method === "eth_call" || method === "eth_estimateGas")
        throw rpcError("execution reverted");
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(initial as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      pinned,
    ] as never);

    await expect(writeContract(params)).rejects.toThrow("execution reverted");
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it("sends once when one pinned endpoint hangs and another succeeds", async () => {
    const initial = client((method) => {
      if (method === "eth_blockNumber") return "0xb0";
      if (method === "eth_call") throw rpcError("execution reverted");
      if (method === "eth_estimateGas")
        throw new TimeoutError({ body: {}, url: "https://rpc.test" });
      throw rpcError("unsupported");
    });
    const hanging = {
      getBlockNumber: vi.fn().mockResolvedValue(0xb1n),
      simulateContract: vi.fn(() => new Promise(() => {})),
      estimateContractGas: vi.fn(() => new Promise(() => {})),
    };
    const good = client((method) => {
      if (method === "eth_blockNumber") return "0xb1";
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x5208";
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getSubmissionClient).mockReturnValue(initial as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      hanging,
      good,
    ] as never);

    await writeContract(params);
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  });

  it("reports a preflight transport error when all pinned endpoints hang", async () => {
    const initial = client((method) => {
      if (method === "eth_blockNumber") return "0xc0";
      if (method === "eth_call") throw rpcError("execution reverted");
      if (method === "eth_estimateGas")
        throw new TimeoutError({ body: {}, url: "https://rpc.test" });
      throw rpcError("unsupported");
    });
    const hanging = {
      getBlockNumber: vi.fn().mockResolvedValue(0xc1n),
      simulateContract: vi.fn(() => new Promise(() => {})),
      estimateContractGas: vi.fn(() => new Promise(() => {})),
    };
    vi.mocked(clients.getSubmissionClient).mockReturnValue(initial as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      hanging,
    ] as never);
    const started = Date.now();

    await expect(writeContract(params)).rejects.toMatchObject({
      name: "SubmissionPreflightError",
    });
    expect(Date.now() - started).toBeLessThan(10_500);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  }, 12_000);
});
