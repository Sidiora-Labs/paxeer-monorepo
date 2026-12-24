import { describe, expect, it, vi } from "vitest";

const accountA = "0x00000000000000000000000000000000000000a1" as const;
const accountB = "0x00000000000000000000000000000000000000b2" as const;
const order = [accountA, 0n, true, 0, 0n, 100n, 1000n, 10n, accountA, 1n, true];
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
  "0x",
  0n,
];

let mode: "good" | "failed" = "good";
const fakeClient = {
  readContract: vi.fn(async (call: any) => {
    if (call.functionName === "getUserOrderIds") return [1n];
    return [];
  }),
  multicall: vi.fn(async (input: any) =>
    input.contracts.map((call: any) =>
      mode === "failed"
        ? { status: "failure", error: new Error("timeout") }
        : {
            status: "success",
            result: call.functionName === "getOrder" ? order : detail,
          },
    ),
  ),
};

vi.mock("./core/viem/clients", () => ({
  getPublicClient: () => fakeClient,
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

describe("nativeRequest chain order reads", () => {
  it("does not turn a failed first chain read into an empty result", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    updateNativeSnapshot({ address: accountA, connected: true });
    mode = "failed";
    await expect(nativeRequest("/v1/orders?status=INCOMPLETE")).rejects.toThrow(
      "Unable to read every open order",
    );
  });

  it("keeps the cached row after a later whole-list failure", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    updateNativeSnapshot({ address: accountA, connected: true });
    mode = "good";
    const first = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(first.data.rows).toHaveLength(1);
    mode = "failed";
    const second = await nativeRequest("/v1/orders?status=INCOMPLETE");
    expect(second.data.rows).toHaveLength(1);
  });

  it("does not use another account's cached list", async () => {
    const { updateNativeSnapshot } = await import("./runtime");
    const { nativeRequest } = await import("./nativeClient");
    updateNativeSnapshot({ address: accountB, connected: true });
    mode = "failed";
    await expect(nativeRequest("/v1/orders?status=INCOMPLETE")).rejects.toThrow(
      "Unable to read every open order",
    );
  });
});
