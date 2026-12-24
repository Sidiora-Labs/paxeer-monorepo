import { describe, expect, it, vi } from "vitest";
vi.mock("../viem/clients", () => ({ getPublicClient: vi.fn() }));
vi.mock("./config", () => ({
  PERPS_MARKETS: [{ marketId: 0, symbol: "BTC" }],
  COLLATERAL_TOKENS: {
    usdl: { address: "0x0000000000000000000000000000000000000002" },
  },
}));
import { readChainOpenOrders, readChainOpenPositions } from "./chainLists";

const account = "0x0000000000000000000000000000000000000001" as `0x${string}`;
const fake = (
  ids: bigint[],
  order: unknown,
  detail: unknown,
  position: unknown,
  positionDetail: unknown,
) =>
  ({
    readContract: async (call: any) =>
      call.functionName === "getUserOrderIds" ||
      call.functionName === "getUserPositionIds"
        ? ids
        : [1n, account, 0n, true, 0n, 0n, 100n, 100n, 0n, 0n, true],
    multicall: async (input: any) =>
      input.contracts.map((call: any) => ({
        status: "success",
        result:
          call.functionName === "getOrder"
            ? order
            : call.functionName === "getOrderDetails"
              ? detail
              : call.functionName === "getPosition"
                ? position
                : positionDetail,
      })),
  }) as any;

describe("chain open lists", () => {
  it("lists an order held by chain even without indexer data", async () => {
    const order = [
      account,
      0n,
      true,
      0,
      0n,
      100n,
      1000n,
      10n,
      account,
      1n,
      true,
    ];
    const detail = [
      1n,
      account,
      0n,
      true,
      0,
      0,
      0,
      false,
      100n,
      0n,
      0n,
      1000n,
      0n,
      0n,
      10n,
      0n,
      "0x",
      0n,
    ];
    const rows = await readChainOpenOrders(
      account,
      fake([1n], order, detail, [], []),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].order_id).toBe("1");
  });

  it("does not list an inactive order", async () => {
    const order = [
      account,
      0n,
      true,
      0,
      0n,
      100n,
      1000n,
      10n,
      account,
      1n,
      false,
    ];
    const detail = [
      1n,
      account,
      0n,
      true,
      0,
      0,
      0,
      false,
      100n,
      0n,
      0n,
      1000n,
      0n,
      0n,
      10n,
      0n,
      "0x",
      0n,
    ];
    expect(
      await readChainOpenOrders(account, fake([1n], order, detail, [], [])),
    ).toEqual([]);
  });

  it("lists a position held by chain", async () => {
    const position = [
      account,
      0n,
      true,
      1000n,
      100n,
      account,
      100n,
      100n,
      1n,
      true,
    ];
    const detail = [
      1n,
      account,
      0n,
      true,
      10n,
      1000n,
      100n,
      10n,
      0n,
      0n,
      50n,
      0n,
      0n,
      1n,
    ];
    const rows = await readChainOpenPositions(
      account,
      fake([1n], [], [], position, detail),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].positionId).toBe("1");
  });
});
