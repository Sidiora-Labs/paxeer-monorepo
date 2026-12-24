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

  it("keeps a previously known row when one multicall row fails", async () => {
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
    const previous = [{ order_id: "2", type: "LIMIT" }];
    const client = fake([1n, 2n], order, detail, [], []);
    client.multicall = async (input: any) =>
      input.contracts.map((call: any) =>
        call.args?.[0] === 2n
          ? { status: "failure", error: new Error("timeout") }
          : {
              status: "success",
              result: call.functionName === "getOrder" ? order : detail,
            },
      );
    const rows = await readChainOpenOrders(account, client, { previous });
    expect(rows.map((row) => row.order_id)).toEqual(["1", "2"]);
  });

  it("fails the first read instead of returning an empty list", async () => {
    const client = fake([1n], [], [], [], []);
    client.multicall = async (input: any) =>
      input.contracts.map(() => ({
        status: "failure",
        error: new Error("timeout"),
      }));
    await expect(readChainOpenOrders(account, client)).rejects.toThrow(
      "Unable to read every open order",
    );
  });

  it("drops a row only when the chain says it is inactive", async () => {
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

  it("passes a receipt block to every chain read", async () => {
    const seen: any[] = [];
    const client = fake([], [], [], [], []);
    client.readContract = async (call: any) => {
      seen.push(call);
      return [];
    };
    await readChainOpenOrders(account, client, { blockNumber: 42n });
    expect(seen[0].blockNumber).toBe(42n);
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
