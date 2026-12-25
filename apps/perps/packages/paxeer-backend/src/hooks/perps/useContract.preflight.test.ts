import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: {
    getBlockNumber: vi.fn(),
    simulateContract: vi.fn(),
    estimateContractGas: vi.fn(),
    estimateFeesPerGas: vi.fn(),
  },
  wallet: { writeContract: vi.fn() },
}));

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: () => state.client,
  getSubmissionClient: () => state.client,
  getEndpointClients: () => [state.client],
  getPreflightEndpointClients: () => [state.client],
  getWalletClient: async () => ({
    account: { address: "0x0000000000000000000000000000000000000001" },
    writeContract: state.wallet.writeContract,
  }),
}));
vi.mock("@paxeer-network/paxeer-backend/core/chain", () => ({
  paxeerChain: { id: 125 },
}));

const { writeContract } = await import("./useContract");

describe("writeContract preflight refusal", () => {
  it("marks a gas recheck refusal before any wallet request", async () => {
    const refusal = Object.assign(new Error("The slippage bound was exceeded."), {
      data: "0x08c379a0",
      name: "ContractFunctionExecutionError",
    });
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
});
