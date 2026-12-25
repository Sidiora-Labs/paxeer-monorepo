import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  type PublicClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { paxeerChain } from "./core/chain";
import { PerpsPrecompileABI } from "./core/network/abi/PerpsPrecompile";

const accountA = "0x00000000000000000000000000000000000000a1" as const;
const accountB = "0x00000000000000000000000000000000000000b2" as const;
const accountC = "0x00000000000000000000000000000000000000c3" as const;
const accountD = "0x00000000000000000000000000000000000000d4" as const;
const accountE = "0x00000000000000000000000000000000000000e5" as const;
const order = (user = accountA, active = true) => [
  user,
  0n,
  true,
  0,
  0n,
  100n,
  1000n,
  10n,
  user,
  1n,
  active,
];
const detail = [
  1n,
  accountA,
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
  "0x00000000000000000000000000000000",
  0n,
];

let mode: "good" | "failed" | "empty" | "down" = "good";
let reduceOnly = false;
let activeClient: PublicClient;
let listReads = 0;

vi.mock("./core/viem/clients", () => ({
  getPublicClient: () => activeClient,
  getEndpointClients: () => [activeClient],
}));
vi.mock("./core/wagmi", () => ({ wagmiConfig: {} }));
vi.mock("./core/wallet/embedded", () => ({
  paxeerEmbeddedConnector: vi.fn(),
  PAXEER_CONNECTOR_ID: "paxeer",
}));
vi.mock("./nativeTrading", () => ({
  executeNativeOrder: vi.fn(),
  cancelNativeOrder: vi.fn(),
}));
vi.mock("./hooks/perps/useSubgraph", async () => {
  const actual = await vi.importActual<
    typeof import("./hooks/perps/useSubgraph")
  >("./hooks/perps/useSubgraph");
  return { ...actual, subgraphQuery: vi.fn(async () => ({ orders: [] })) };
});

function makeClient() {
  const request = async ({
    method,
    params,
  }: {
    method: string;
    params?: any[];
  }) => {
    if (method === "eth_chainId") return "0x7d";
    if (mode === "down") throw new Error("timeout");
    if (method === "eth_blockNumber") return "0x5";
    if (method !== "eth_call") throw new Error(`unexpected ${method}`);
    const decoded = decodeFunctionData({
      abi: PerpsPrecompileABI,
      data: (params?.[0] as { data: `0x${string}` }).data,
    });
    if (decoded.functionName === "getUserOrderIds") listReads += 1;
    if (mode === "failed" && decoded.functionName === "getOrder")
      throw new Error("timeout");
    const result =
      decoded.functionName === "getUserOrderIds"
        ? mode === "empty"
          ? []
          : [1n]
        : decoded.functionName === "getOrder"
          ? order(reduceOnly ? accountE : accountA)
          : reduceOnly
            ? detail.map((value, index) =>
                index === 1 ? accountE : index === 7 ? true : value,
              )
            : detail;
    return encodeFunctionResult({
      abi: PerpsPrecompileABI,
      functionName: decoded.functionName,
      result: result as never,
    });
  };
  return createPublicClient({
    chain: paxeerChain,
    transport: custom({ request }),
  });
}

describe("nativeRequest chain order reads", () => {
  it("keeps reduce_only from the chain answer in the pending list row", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    reduceOnly = true;
    updateNativeSnapshot({ address: accountE, connected: true });
    const response = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(response.data.rows[0].reduce_only).toBe(true);
    reduceOnly = false;
  });

  it("keeps indexer limit rows as priced orders without a trigger price", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    const { subgraphQuery } = await import("./hooks/perps/useSubgraph");
    vi.mocked(subgraphQuery).mockResolvedValueOnce({
      orders: [
        {
          orderId: "11",
          userAddress: accountA,
          marketId: 0,
          orderType: 0,
          orderTypeName: "Limit",
          isLong: true,
          triggerPrice: "9000000000000000000",
          limitPrice: "9000000000000000000",
          reduceOnly: false,
          sizeUsd: "900000000000000000000",
          remainingSize: "900000000000000000000",
          filledBase: "0",
          status: "PENDING",
          placedAt: "1",
          resolvedAt: null,
          executionPrice: null,
        },
        {
          orderId: "12",
          userAddress: accountA,
          marketId: 0,
          orderType: 0,
          orderTypeName: "Limit",
          isLong: false,
          triggerPrice: "9000000000000000000",
          limitPrice: "9000000000000000000",
          reduceOnly: false,
          sizeUsd: "900000000000000000000",
          remainingSize: "900000000000000000000",
          filledBase: "0",
          status: "PENDING",
          placedAt: "1",
          resolvedAt: null,
          executionPrice: null,
        },
      ],
    } as any);
    updateNativeSnapshot({ address: accountA, connected: true });
    const response = await nativeRequest("/v1/orders?status=ALL");
    expect(response.data.rows).toHaveLength(2);
    expect(response.data.rows.map((row: any) => row.side)).toEqual([
      "BUY",
      "SELL",
    ]);
    expect(response.data.rows.map((row: any) => row.price)).toEqual([9, 9]);
    expect(
      response.data.rows.every((row: any) => row.trigger_price === undefined),
    ).toBe(true);
  });

  it("keeps a known reduce-only mark when a later row omits the field", async () => {
    const { preserveKnownReduceOnlyRows } = await import("./nativeClient");
    const next = [{ order_id: "1", symbol: "PERP_PAX_USDC" }] as any;
    next.blockNumber = 42n;
    next.stale = true;
    const rows = preserveKnownReduceOnlyRows(
      [{ order_id: "1", reduce_only: true }],
      next,
    );
    expect(rows[0]).toMatchObject({ order_id: "1", reduce_only: true });
    expect(rows.blockNumber).toBe(42n);
    expect(rows.stale).toBe(true);
  });

  it("uses the real viem chain-list client for a failed first read", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    updateNativeSnapshot({ address: accountA, connected: true });
    mode = "failed";
    await expect(nativeRequest("/v1/orders?status=INCOMPLETE")).rejects.toThrow(
      "Unable to read every open order",
    );
  });

  it("keeps the cached row after a later whole-list failure", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    updateNativeSnapshot({ address: accountA, connected: true });
    mode = "good";
    const first = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(first.data.rows).toHaveLength(1);
    mode = "failed";
    const second = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(second.data.rows).toHaveLength(1);
  });

  it("keeps a list that was read as empty when the next read fails", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    updateNativeSnapshot({ address: accountC, connected: true });
    mode = "empty";
    const first = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(first.data.rows).toHaveLength(0);
    mode = "down";
    const later = Date.now() + 6_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => later);
    try {
      const second = await nativeRequest("/v1/orders?status=INCOMPLETE");
      expect(second.data.rows).toHaveLength(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("shares one chain read between every table that asks at once", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    updateNativeSnapshot({ address: accountD, connected: true });
    mode = "empty";
    listReads = 0;
    const answers = await Promise.all(
      Array.from({ length: 12 }, () =>
        nativeRequest("/v1/orders?status=INCOMPLETE"),
      ),
    );
    expect(answers.every((answer) => answer.data.rows.length === 0)).toBe(true);
    expect(listReads).toBe(1);
  });

  it("does not use another account's cached list", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    activeClient = makeClient();
    updateNativeSnapshot({ address: accountB, connected: true });
    mode = "failed";
    await expect(nativeRequest("/v1/orders?status=INCOMPLETE")).rejects.toThrow(
      "Unable to read every open order",
    );
  });

  it("continues Cancel all after one order refuses", async () => {
    const { cancelNativeOrdersSequentially } = await import("./nativeClient");
    const attempted: string[] = [];
    await expect(
      cancelNativeOrdersSequentially(["1", "2", "3"], async (id) => {
        attempted.push(id);
        if (id === "2") throw new Error("refused");
        return id;
      }),
    ).rejects.toThrow("2 of 3 orders cancelled. 1 still open.");
    expect(attempted).toEqual(["1", "2", "3"]);
  });

  it("keeps the preflight marker through the native batch wrapper", async () => {
    const { executeNativeOrder } = await import("./nativeTrading");
    const { nativeRequest } = await import("./nativeClient");
    const refusal = Object.assign(new Error("The price is stale."), {
      submissionPhase: "preflight",
    });
    vi.mocked(executeNativeOrder).mockRejectedValueOnce(refusal);

    let caught: unknown;
    try {
      await nativeRequest("/v1/batch-order", {
        method: "POST",
        body: JSON.stringify({ orders: [{ symbol: "PERP_PAX_USDC" }] }),
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      cause: expect.objectContaining({ submissionPhase: "preflight" }),
    });
  });
});
