import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: {
    getBlockNumber: vi.fn(),
    readContract: vi.fn(),
    simulateContract: vi.fn(),
    estimateContractGas: vi.fn(),
    estimateFeesPerGas: vi.fn(),
  },
  endpoints: [] as any[],
  wallet: { writeContract: vi.fn() },
}));

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: () => state.client,
  getSubmissionClient: () => state.client,
  getEndpointClients: () =>
    state.endpoints.length > 0 ? state.endpoints : [state.client],
  getPreflightEndpointClients: () =>
    state.endpoints.length > 0 ? state.endpoints : [state.client],
  getWalletClient: async () => ({
    account: { address: "0x0000000000000000000000000000000000000001" },
    writeContract: state.wallet.writeContract,
  }),
}));
vi.mock("@paxeer-network/paxeer-backend/core/chain", () => ({
  paxeerChain: { id: 125 },
}));

const {
  actionReadContract,
  recordObservedBlock,
  resetObservedBlock,
  writeContract,
} = await import("./useContract");

const call = {
  address: "0x0000000000000000000000000000000000000015" as const,
  abi: [],
  functionName: "quoteOpenPosition",
};

const transportError = (message = "RPC transport failed") =>
  Object.assign(new Error(message), { name: "RpcRequestError" });

describe.sequential("actionReadContract slow reads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    resetObservedBlock();
    state.endpoints = [];
    state.client.getBlockNumber.mockReset().mockResolvedValue(100n);
    state.client.readContract.mockReset();
  });

  afterEach(() => {
    state.endpoints = [];
    vi.useRealTimers();
  });

  it("takes a slow shared-client answer on the no-observed-block path", async () => {
    state.client.readContract.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve("slow-shared"), 3_100),
        ),
    );

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(3_099);
    expect(state.client.readContract).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("slow-shared");
  });

  it("rechecks a missing head once", async () => {
    state.client.readContract.mockRejectedValue(transportError());
    const endpoint = {
      getBlockNumber: vi
        .fn()
        .mockRejectedValueOnce(new Error("head unavailable"))
        .mockResolvedValueOnce(100n),
      readContract: vi.fn().mockResolvedValue("head-recovered"),
    };
    state.endpoints = [endpoint];

    await expect(actionReadContract(call)).resolves.toBe("head-recovered");
    expect(endpoint.getBlockNumber).toHaveBeenCalledTimes(2);
  });

  it("takes a slow pinned answer on the observed-block path", async () => {
    recordObservedBlock(10n);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve("slow-pinned"), 3_100),
          ),
      ),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(3_099);
    expect(endpoint.readContract).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("slow-pinned");
  });

  it("falls from a transport error to a pinned read within the same budget", async () => {
    state.client.readContract.mockRejectedValue(
      transportError("transport timeout"),
    );
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn(
        () =>
          new Promise((resolve) => setTimeout(() => resolve("pinned"), 3_100)),
      ),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(3_800);
    await expect(result).resolves.toBe("pinned");
    expect(endpoint.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ blockNumber: 100n }),
    );
  });

  it("duplicates an endpoint after 2.5 seconds and takes the second answer", async () => {
    recordObservedBlock(1n);
    let reads = 0;
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn(() => {
        reads++;
        return reads === 1 ? new Promise(() => {}) : Promise.resolve("second");
      }),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(result).resolves.toBe("second");
    expect(endpoint.readContract).toHaveBeenCalledTimes(2);
  });

  it("retries an immediate transport error", async () => {
    recordObservedBlock(2n);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi
        .fn()
        .mockRejectedValueOnce(transportError("transport timeout"))
        .mockResolvedValueOnce("retry"),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(250);
    await expect(result).resolves.toBe("retry");
    expect(endpoint.readContract).toHaveBeenCalledTimes(2);
  });

  it("takes the one slow endpoint when four other endpoints fail", async () => {
    recordObservedBlock(3n);
    const endpoints = Array.from({ length: 5 }, (_, index) => ({
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract:
        index === 4
          ? vi.fn(
              () =>
                new Promise((resolve) =>
                  setTimeout(() => resolve("six-seconds"), 6_000),
                ),
            )
          : vi.fn().mockRejectedValue(transportError("application failure")),
    }));
    state.endpoints = endpoints;

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(6_700);
    await expect(result).resolves.toBe("six-seconds");
  });

  it("ends at ten seconds with the submission-timeout catalog sentence", async () => {
    recordObservedBlock(4n);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn(() => new Promise(() => {})),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call).catch((value) => value);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await result;
    const { classifyError } =
      await import("@paxeer-network/paxeer-backend/core/errors/classify");
    expect(classifyError(error).code).toBe("RPC_SUBMISSION_TIMEOUT");
    expect(classifyError(error).message).toBe(
      "The network did not answer in time, so nothing was sent.",
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("throws a revert immediately and sends one request", async () => {
    recordObservedBlock(5n);
    const revert = Object.assign(new Error("slippage"), { data: "0x1234" });
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn().mockRejectedValue(revert),
    };
    state.endpoints = [endpoint];

    await expect(actionReadContract(call)).rejects.toBe(revert);
    expect(endpoint.readContract).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls from a revert on the shared path to the pinned path", async () => {
    const revert = Object.assign(new Error("slippage"), { data: "0x1234" });
    state.client.readContract.mockRejectedValue(revert);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn().mockResolvedValue("pinned-after-revert"),
    };
    state.endpoints = [endpoint];

    await expect(actionReadContract(call)).resolves.toBe("pinned-after-revert");
    expect(endpoint.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ blockNumber: 100n }),
    );
  });

  it("keeps the observed block when a head is lagging", async () => {
    recordObservedBlock(1_000n);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(999n),
      readContract: vi.fn().mockResolvedValue("observed-block"),
    };
    state.endpoints = [endpoint];

    await expect(actionReadContract(call)).resolves.toBe("observed-block");
    expect(endpoint.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ blockNumber: 1_000n }),
    );
  });

  it("takes a head that arrives after the first head window", async () => {
    state.client.readContract.mockRejectedValue(transportError());
    const endpoint = {
      getBlockNumber: vi.fn(
        () => new Promise((resolve) => setTimeout(() => resolve(100n), 1_500)),
      ),
      readContract: vi.fn().mockResolvedValue("late-head"),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(result).resolves.toBe("late-head");
  });

  it("follows a transport cause chain on the shared path", async () => {
    const cause = transportError("node timed out");
    state.client.readContract.mockRejectedValue(
      Object.assign(new Error("fallback failed"), { cause }),
    );
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn().mockResolvedValue("cause-chain-retry"),
    };
    state.endpoints = [endpoint];

    await expect(actionReadContract(call)).resolves.toBe("cause-chain-retry");
  });

  it("backs off transport retries and stops after five requests", async () => {
    recordObservedBlock(1_001n);
    const endpoint = {
      getBlockNumber: vi.fn().mockResolvedValue(100n),
      readContract: vi.fn().mockRejectedValue(transportError()),
    };
    state.endpoints = [endpoint];

    const result = actionReadContract(call).catch((value) => value);
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(endpoint.readContract).toHaveBeenCalledTimes(5);
  });
});

describe("writeContract preflight refusal", () => {
  it("marks a gas recheck refusal before any wallet request", async () => {
    const refusal = Object.assign(
      new Error("The slippage bound was exceeded."),
      {
        data: "0x08c379a0",
        name: "ContractFunctionExecutionError",
      },
    );
    state.client.getBlockNumber.mockResolvedValue(123n);
    state.client.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });
    state.client.simulateContract
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(refusal);
    state.client.estimateContractGas.mockRejectedValue(refusal);
    state.wallet.writeContract.mockReset();

    await expect(
      writeContract({
        address: "0x0000000000000000000000000000000000000015",
        abi: [],
        functionName: "openPosition",
      }),
    ).rejects.toBe(refusal);
    expect(refusal).toMatchObject({ submissionPhase: "preflight" });
    expect(state.wallet.writeContract).not.toHaveBeenCalled();
  });

  it.each([
    ["no block is open; retry", "preflight"],
    ["replacement transaction underpriced", undefined],
  ])("asks the wallet once when it answers %s", async (text, phase) => {
    const refusal = Object.assign(new Error("Internal JSON-RPC error."), {
      data: { code: -32000, message: text },
    });
    state.client.getBlockNumber.mockResolvedValue(123n);
    state.client.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 10n,
    });
    state.client.simulateContract.mockReset().mockResolvedValue(undefined);
    state.client.estimateContractGas.mockReset().mockResolvedValue(100_000n);
    state.wallet.writeContract.mockReset().mockRejectedValue(refusal);

    await expect(
      writeContract({
        address: "0x0000000000000000000000000000000000000015",
        abi: [],
        functionName: "openPosition",
      }),
    ).rejects.toBe(refusal);
    expect((refusal as { submissionPhase?: string }).submissionPhase).toBe(
      phase,
    );
    expect(state.wallet.writeContract).toHaveBeenCalledTimes(1);
  });
});
