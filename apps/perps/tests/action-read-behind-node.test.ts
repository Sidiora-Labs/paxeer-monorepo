import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublicClient,
  custom,
  encodeErrorResult,
  encodeAbiParameters,
  RpcRequestError,
} from "viem";
import { paxeerChain } from "../packages/paxeer-backend/src/core/chain";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import { buildGetOrder } from "../packages/paxeer-backend/src/core/perps/calls";

const address = "0x0000000000000000000000000000000000001015" as const;
const call = buildGetOrder(1n);
const unknownPosition = encodeErrorResult({
  abi: PerpsPrecompileABI,
  errorName: "PerpsUnknownPosition",
});
const slippage = encodeErrorResult({
  abi: PerpsPrecompileABI,
  errorName: "PerpsSlippageExceeded",
});
const orderResult = encodeAbiParameters(
  [
    { type: "address" },
    { type: "uint256" },
    { type: "bool" },
    { type: "uint8" },
    { type: "uint256" },
    { type: "uint256" },
    { type: "uint256" },
    { type: "uint256" },
    { type: "address" },
    { type: "uint256" },
    { type: "bool" },
  ],
  [
    "0x0000000000000000000000000000000000000001",
    0n,
    false,
    0,
    0n,
    0n,
    0n,
    0n,
    address,
    0n,
    false,
  ],
);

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

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getPreflightEndpointClients: vi.fn(),
  getEndpointClients: vi.fn(() => []),
  getWalletClient: vi.fn(),
  getSubmissionClient: vi.fn(),
}));

const clients =
  await import("@paxeer-network/paxeer-backend/core/viem/clients");
const { actionReadContract, recordObservedBlock } =
  await import("../packages/paxeer-backend/src/hooks/perps/useContract");

describe("action reads", () => {
  beforeEach(() => {
    vi.mocked(clients.getPublicClient).mockReset();
    vi.mocked(clients.getPreflightEndpointClients).mockReset();
  });

  it("pins after a stale first endpoint and returns the good quote", async () => {
    const stale = client((method, params) => {
      if (method === "eth_blockNumber") return "0x64";
      if (method === "eth_call" && params?.[1] === "latest")
        throw rpcError("execution reverted", unknownPosition);
      throw rpcError("unsupported");
    });
    const good = client((method, params) => {
      if (method === "eth_blockNumber") return "0x65";
      if (method === "eth_call" && params?.[1] === "0x65") return orderResult;
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getPublicClient).mockReturnValue(stale as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      stale,
      good,
    ] as never);
    await expect(actionReadContract(call)).resolves.toBeTruthy();
  });

  it("keeps a real refusal at the pinned height", async () => {
    const refusing = client((method) => {
      if (method === "eth_blockNumber") return "0x65";
      if (method === "eth_call") throw rpcError("execution reverted", slippage);
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getPublicClient).mockReturnValue(refusing as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      refusing,
    ] as never);
    await expect(actionReadContract(call)).rejects.toThrow();
  });

  it("does not pin a fresh successful read", async () => {
    const fresh = client((method) => {
      if (method === "eth_call") return orderResult;
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getPublicClient).mockReturnValue(fresh as never);
    await expect(actionReadContract(call)).resolves.toBeTruthy();
    expect(clients.getPreflightEndpointClients).not.toHaveBeenCalled();
  });

  it("uses the observed receipt block over stale endpoint heads", async () => {
    recordObservedBlock(200n);
    const endpoint = client((method, params) => {
      if (method === "eth_blockNumber") return "0xc7";
      if (method === "eth_call" && params?.[1] === "0xc8") return orderResult;
      throw rpcError("unsupported");
    });
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue([
      endpoint,
    ] as never);
    await expect(actionReadContract(call)).resolves.toBeTruthy();
  });
});
