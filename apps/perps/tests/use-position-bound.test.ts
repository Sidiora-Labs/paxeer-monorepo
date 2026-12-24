import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  write: vi.fn(),
  wait: vi.fn(),
  quoteClose: vi.fn(),
  quotePartial: vi.fn(),
  quoteMarket: vi.fn(),
  planClose: vi.fn(),
  planPartial: vi.fn(),
}));

vi.mock("../packages/paxeer-backend/src/core/viem/clients", () => ({
  getConnectedAddress: () => "0x0000000000000000000000000000000000000001",
}));
vi.mock(
  "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile",
  () => ({
    PerpsPrecompileABI: [],
  }),
);
vi.mock("../packages/paxeer-backend/src/core/network/precompiles", () => ({
  PRECOMPILES: { perps: "0x0000000000000000000000000000000000001015" },
}));
vi.mock("../packages/paxeer-backend/src/core/perps/config", () => ({
  COLLATERAL_TOKENS: {
    usdl: { address: "0x0000000000000000000000000000000000000003" },
  },
  erc20Abi: [],
}));
vi.mock("../packages/paxeer-backend/src/core/perps/calls", () => ({
  buildGetPosition: () => ({ functionName: "getPosition" }),
  buildGetPositionDetails: () => ({ functionName: "getPositionDetails" }),
  buildGetUserPositionIds: () => ({ functionName: "getUserPositionIds" }),
}));
vi.mock("../packages/paxeer-backend/src/core/perps/positionWrites", () => ({
  positionFromTuple: () => ({ active: true, isLong: true, marketId: 1n }),
  planClose: (...args: any[]) => h.planClose(...args),
  planPartialClose: (...args: any[]) => h.planPartial(...args),
  planOpen: vi.fn(),
  planAddSize: vi.fn(),
  planCollateral: vi.fn(),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useQuoter", () => ({
  useQuoter: () => ({
    quoteClosePosition: h.quoteClose,
    quotePartialClose: h.quotePartial,
    quoteMarket: h.quoteMarket,
  }),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useContract", () => ({
  actionReadContract: vi.fn(async () => []),
  readContract: vi.fn(async () => []),
  writeContract: (...args: any[]) => h.write(...args),
  waitForTx: (...args: any[]) => h.wait(...args),
}));
vi.mock("../packages/paxeer-backend/src/hooks/perps/useAccount", () => ({
  getAllowance: vi.fn(async () => 0n),
}));
vi.mock("../packages/paxeer-backend/src/hooks/spot/useSpotApprovals", () => ({
  SPOT_NATIVE_TOKENS: new Set(),
}));
vi.mock("../packages/paxeer-backend/src/core/errors/classify", () => ({
  makeError: (code: string) => Object.assign(new Error(code), { code }),
  precompileErrorName: (error: any) => error?.data?.errorName ?? null,
}));

const { usePosition } =
  await import("../packages/paxeer-backend/src/hooks/perps/usePosition");

describe("usePosition close bound forwarding", () => {
  it("forwards the trader bound to a whole close plan", async () => {
    h.quoteClose.mockResolvedValue({ exitPrice: 3_000n * 10n ** 18n });
    h.planClose.mockReturnValue([{ functionName: "closePositionWithParams" }]);
    h.write.mockResolvedValue("0xhash");
    h.wait.mockResolvedValue({
      transactionHash: "0xhash",
      blockNumber: 1n,
      logs: [],
    });
    await usePosition().closePosition(9n, 300);
    expect(h.planClose).toHaveBeenCalledWith({
      positionId: 9n,
      isLong: true,
      exitPrice: 3_000n * 10n ** 18n,
      slippageBps: 300,
    });
  });

  it("forwards the trader bound to a partial fallback close", async () => {
    h.quotePartial.mockRejectedValue({
      data: { errorName: "PerpsSlippageExceeded" },
    });
    h.planPartial.mockReturnValue([
      { functionName: "closePositionWithParams" },
    ]);
    h.quoteMarket.mockResolvedValue({ markPrice: 3_000n * 10n ** 18n });
    h.write.mockResolvedValue("0xhash");
    h.wait.mockResolvedValue({
      transactionHash: "0xhash",
      blockNumber: 1n,
      logs: [],
    });
    await usePosition().partialClose(9n, 100n, 300);
    expect(h.planPartial).toHaveBeenCalledWith({
      positionId: 9n,
      isLong: true,
      closeSizeUsd: 100n,
      exitPrice: 2_970n * 10n ** 18n,
      slippageBps: 300,
    });
  });
});
