import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { paxeerChain } from "../chain";
import { PerpsPrecompileABI } from "../network/abi/PerpsPrecompile";
import {
  endpointAtBlock,
  readChainOpenOrders,
  readChainOpenPositions,
} from "./chainLists";

vi.mock("../viem/clients", () => ({ getPublicClient: vi.fn() }));

const account = "0x0000000000000000000000000000000000000001" as const;
const otherAccount = "0x0000000000000000000000000000000000000002" as const;
const order = (id: bigint, user = account, active = true) => [
  user,
  0n,
  true,
  0,
  0n,
  100n,
  1000n,
  10n,
  user,
  id,
  active,
];
const orderDetail = (id: bigint) => [
  id,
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
  1000000000n,
  2500000000000000000n,
  10n,
  0n,
  "0x00000000000000000000000000000000",
  0n,
];
const position = (id: bigint, user = account, active = true) => [
  user,
  0n,
  true,
  1000n,
  100n,
  account,
  100n,
  100n,
  id,
  active,
];
const positionDetail = (id: bigint) => [
  id,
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
  0n,
];

type Fixture = {
  block: bigint;
  orderIds?: bigint[];
  positionIds?: bigint[];
  orders?: Map<bigint, readonly unknown[]>;
  orderDetails?: Map<bigint, readonly unknown[]>;
  positions?: Map<bigint, readonly unknown[]>;
  positionDetails?: Map<bigint, readonly unknown[]>;
  failures?: Set<string>;
  unavailableAfter?: Map<string, bigint>;
};

function makeClient(state: Fixture) {
  const calls: { functionName: string; block: bigint }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const request = async ({
    method,
    params,
  }: {
    method: string;
    params?: any[];
  }) => {
    if (method === "eth_chainId") return "0x7d";
    if (method === "eth_blockNumber") return `0x${state.block.toString(16)}`;
    if (method !== "eth_call") throw new Error(`unexpected ${method}`);
    const tx = params?.[0] as { data: `0x${string}` };
    const block = BigInt(params?.[1] ?? `0x${state.block.toString(16)}`);
    const decoded = decodeFunctionData({
      abi: PerpsPrecompileABI,
      data: tx.data,
    });
    const id = decoded.args?.[0] as bigint | undefined;
    const key =
      id === undefined ? decoded.functionName : `${decoded.functionName}:${id}`;
    calls.push({ functionName: decoded.functionName, block });
    if (
      state.unavailableAfter?.has(key) &&
      block > state.unavailableAfter.get(key)!
    )
      throw new Error("block not available on this endpoint");
    if (state.failures?.has(key)) throw new Error("fixture failure");
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight -= 1;
    let result: readonly unknown[];
    switch (decoded.functionName) {
      case "getUserOrderIds":
        result = state.orderIds ?? [];
        break;
      case "getUserPositionIds":
        result = state.positionIds ?? [];
        break;
      case "getOrder":
        result = state.orders?.get(id!) ?? order(id!);
        break;
      case "getOrderDetails":
        result = state.orderDetails?.get(id!) ?? orderDetail(id!);
        break;
      case "getPosition":
        result = state.positions?.get(id!) ?? position(id!);
        break;
      case "getPositionDetails":
        result = state.positionDetails?.get(id!) ?? positionDetail(id!);
        break;
      default:
        throw new Error(`unexpected ${decoded.functionName}`);
    }
    return encodeFunctionResult({
      abi: PerpsPrecompileABI,
      functionName: decoded.functionName,
      result: result as never,
    });
  };
  return {
    client: createPublicClient({
      chain: paxeerChain,
      transport: custom({ request }),
    }),
    calls,
    maxInFlight: () => maxInFlight,
  };
}

describe("chain open lists with a real viem client", () => {
  it("polls each endpoint at most once per 200ms while waiting for a block", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const client = {
        getBlockNumber: vi.fn(async () => {
          calls += 1;
          return calls >= 3 ? 10n : 9n;
        }),
      } as any;
      const pending = endpointAtBlock([client], 10n);
      await vi.advanceTimersByTimeAsync(399);
      expect(client.getBlockNumber).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({
        client,
        blockNumber: 10n,
      });
      expect(client.getBlockNumber).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops asking the other endpoints once one has the block", async () => {
    vi.useFakeTimers();
    try {
      const current = { getBlockNumber: vi.fn(async () => 10n) } as any;
      const behind = { getBlockNumber: vi.fn(async () => 9n) } as any;
      await expect(
        endpointAtBlock([behind, current], 10n),
      ).resolves.toMatchObject({ client: current });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(behind.getBlockNumber).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks every endpoint at most 25 times during the five-second budget", async () => {
    vi.useFakeTimers();
    try {
      const first = { getBlockNumber: vi.fn(async () => 9n) } as any;
      const second = { getBlockNumber: vi.fn(async () => 8n) } as any;
      const pending = endpointAtBlock([first, second], 10n);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(pending).resolves.toBeUndefined();
      expect(first.getBlockNumber).toHaveBeenCalledTimes(25);
      expect(second.getBlockNumber).toHaveBeenCalledTimes(25);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads two orders and one position at one snapshot with bounded direct calls", async () => {
    const fixture = makeClient({
      block: 12n,
      orderIds: [1n, 2n],
      positionIds: [3n],
      orders: new Map([
        [1n, order(1n)],
        [2n, order(2n)],
      ]),
      orderDetails: new Map([
        [1n, orderDetail(1n)],
        [2n, orderDetail(2n)],
      ]),
      positions: new Map([[3n, position(3n)]]),
      positionDetails: new Map([[3n, positionDetail(3n)]]),
    });
    const orders = await readChainOpenOrders(account, fixture.client, {
      requiredBlock: 5n,
    });
    const positions = await readChainOpenPositions(account, fixture.client, {
      requiredBlock: 5n,
    });
    expect(orders).toHaveLength(2);
    expect(positions).toHaveLength(1);
    expect(fixture.calls.every((call) => call.block === 12n)).toBe(true);
    expect(fixture.maxInFlight()).toBeLessThanOrEqual(8);
    expect(orders[0].filled_quantity).toBe(2.5);
  });

  it("reads from an endpoint that has reached the block when the first is behind", async () => {
    const row = {
      orderIds: [1n],
      orders: new Map([[1n, order(1n)]]),
      orderDetails: new Map([[1n, orderDetail(1n)]]),
      positions: new Map(),
      positionDetails: new Map(),
    };
    const behind = makeClient({ ...row, block: 5n, orderIds: [] });
    const ahead = makeClient({ ...row, block: 9n });
    const orders = await readChainOpenOrders(account, behind.client, {
      requiredBlock: 8n,
      previous: [],
      endpoints: () => [behind.client, ahead.client],
    });
    expect(orders).toHaveLength(1);
    expect(orders.stale).toBe(false);
    expect(orders.blockNumber).toBe(9n);
    expect(behind.calls).toHaveLength(0);
  });

  it("keeps a failed row and retries a block-lagging endpoint", async () => {
    const fixture = makeClient({
      block: 5n,
      orderIds: [1n, 2n],
      orders: new Map([
        [1n, order(1n)],
        [2n, order(2n)],
      ]),
      orderDetails: new Map([
        [1n, orderDetail(1n)],
        [2n, orderDetail(2n)],
      ]),
      unavailableAfter: new Map([["getOrderDetails:2", 4n]]),
    });
    const rows = await readChainOpenOrders(account, fixture.client, {
      previous: [{ order_id: "2", type: "LIMIT" }],
    });
    expect(rows.map((row) => row.order_id)).toEqual(["2", "1"]);
    expect(rows.stale).toBe(true);
    expect(
      fixture.calls.filter((call) => call.functionName === "getOrderDetails")
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("keeps a position row when its detail is unavailable at the snapshot block", async () => {
    const fixture = makeClient({
      block: 8n,
      positionIds: [1n, 2n],
      positions: new Map([
        [1n, position(1n)],
        [2n, position(2n)],
      ]),
      positionDetails: new Map([
        [1n, positionDetail(1n)],
        [2n, positionDetail(2n)],
      ]),
      unavailableAfter: new Map([["getPositionDetails:2", 7n]]),
    });
    const rows = await readChainOpenPositions(account, fixture.client, {
      previous: [
        {
          positionId: "2",
          status: "open",
          takeProfitPrice: "12000000000000000000",
        },
      ],
    });
    expect(rows.map((row) => row.positionId)).toEqual(["1", "2"]);
    expect(rows[1].takeProfitPrice).toBe("12000000000000000000");
    expect(rows.stale).toBe(true);
  });

  it("does not turn a first hydration failure into an empty list", async () => {
    const fixture = makeClient({
      block: 5n,
      orderIds: [1n],
      failures: new Set(["getOrder:1"]),
    });
    await expect(readChainOpenOrders(account, fixture.client)).rejects.toThrow(
      "Unable to read every open order from the chain",
    );
  });

  it("does not turn a first position hydration failure into an empty list", async () => {
    const fixture = makeClient({
      block: 5n,
      positionIds: [1n],
      failures: new Set(["getPosition:1"]),
    });
    await expect(
      readChainOpenPositions(account, fixture.client),
    ).rejects.toThrow("Unable to read every open position from the chain");
  });

  it("removes an order that ends between two snapshots", async () => {
    const state: Fixture = {
      block: 10n,
      orderIds: [1n],
      orders: new Map([[1n, order(1n, account, true)]]),
      orderDetails: new Map([[1n, orderDetail(1n)]]),
    };
    const fixture = makeClient(state);
    const first = await readChainOpenOrders(account, fixture.client);
    state.block = 20n;
    state.orders!.set(1n, order(1n, account, false));
    const second = await readChainOpenOrders(account, fixture.client, {
      previous: first,
    });
    expect(first).toHaveLength(1);
    expect(second).toEqual([]);
    expect(second.blockNumber).toBe(20n);
  });

  it("does not show an ID owned by another address", async () => {
    const fixture = makeClient({
      block: 3n,
      orderIds: [1n],
      orders: new Map([[1n, order(1n, otherAccount)]]),
    });
    expect(await readChainOpenOrders(account, fixture.client)).toEqual([]);
  });

  it("returns an empty list only when the chain returns no IDs", async () => {
    const fixture = makeClient({ block: 3n, orderIds: [], positionIds: [] });
    expect(await readChainOpenOrders(account, fixture.client)).toEqual([]);
    expect(await readChainOpenPositions(account, fixture.client)).toEqual([]);
    expect(fixture.calls.map((call) => call.functionName)).toEqual([
      "getUserOrderIds",
      "getUserPositionIds",
    ]);
  });

  it("keeps a previously loaded empty list while the endpoint catches up", async () => {
    const fixture = makeClient({ block: 4n, orderIds: [], positionIds: [] });
    const rows = await readChainOpenOrders(account, fixture.client, {
      requiredBlock: 5n,
      previous: [],
    });
    expect(rows).toEqual([]);
    expect(rows.stale).toBe(true);
  });
});
