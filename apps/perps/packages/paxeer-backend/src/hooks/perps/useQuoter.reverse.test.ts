import { beforeEach, describe, expect, it, vi } from "vitest";

const readContract = vi.hoisted(() => vi.fn());

vi.mock("./useContract", () => ({
  actionReadContract: vi.fn(),
  readContract,
}));
vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getConnectedAddress: vi.fn(),
}));

const { readMarkPriceAtBlock } = await import("./useQuoter");

describe("reverse close-block mark", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads from the endpoint that reached the close block", async () => {
    const client = { readContract: vi.fn() } as any;
    client.readContract.mockResolvedValue([100n * 10n ** 18n, 0n, 0n, true]);

    await expect(readMarkPriceAtBlock(3n, 44n, client)).resolves.toBe(100);
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ blockNumber: 44n }),
    );
    expect(readContract).not.toHaveBeenCalled();
  });

  it("rejects a mark whose freshness bit is false", async () => {
    const client = {
      readContract: vi.fn(async () => [100n * 10n ** 18n, 0n, 0n, false]),
    } as any;

    await expect(readMarkPriceAtBlock(3n, 44n, client)).rejects.toThrow(
      "Mark price is not fresh at the close block",
    );
  });
});
