import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublicClient,
  encodeAbiParameters,
  encodeErrorResult,
  http,
} from "viem";
import { paxeerChain } from "../packages/paxeer-backend/src/core/chain";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import { buildGetOrder } from "../packages/paxeer-backend/src/core/perps/calls";

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getPreflightEndpointClients: vi.fn(),
  getEndpointClients: vi.fn(() => []),
  getWalletClient: vi.fn(),
  getSubmissionClient: vi.fn(),
}));

const clients =
  await import("@paxeer-network/paxeer-backend/core/viem/clients");
const { actionReadContract, recordObservedBlock, writeContract } =
  await import("../packages/paxeer-backend/src/hooks/perps/useContract");

const address = "0x0000000000000000000000000000000000001015" as const;
const call = buildGetOrder(1n);
const unknownPosition = encodeErrorResult({
  abi: PerpsPrecompileABI,
  errorName: "PerpsUnknownPosition",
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

type Reply =
  | { result: string; delay?: number }
  | { error: { code: number; message: string; data?: string }; delay?: number }
  | { hang: true };

async function readJson(
  request: IncomingMessage,
): Promise<{ method: string; params?: unknown[] }> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function startRpcServer(
  handler: (method: string, params?: unknown[]) => Reply,
) {
  const server = createServer(async (request, response) => {
    const body = await readJson(request);
    const reply = handler(body.method, body.params);
    if ("hang" in reply) return;
    const send = () => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify(
          "error" in reply
            ? { jsonrpc: "2.0", id: 1, error: reply.error }
            : { jsonrpc: "2.0", id: 1, result: reply.result },
        ),
      );
    };
    if (reply.delay) setTimeout(send, reply.delay);
    else send();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  const client = createPublicClient({
    chain: paxeerChain,
    transport: http(`http://127.0.0.1:${port}`),
  });
  return {
    client,
    close: async () => {
      server.closeAllConnections();
      if (server.listening)
        await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function rpcRefusal() {
  return {
    error: {
      code: -32000,
      message: "execution reverted",
      data: unknownPosition,
    },
  } as const;
}

const wallet = {
  account: { address: "0x0000000000000000000000000000000000000001" as const },
  writeContract: vi.fn(),
};
const writeParams = {
  address,
  abi: PerpsPrecompileABI,
  functionName: "closePosition" as const,
  args: [1n] as const,
};

const openServers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => server.close()));
});

beforeEach(() => {
  vi.mocked(clients.getPublicClient).mockReset();
  vi.mocked(clients.getPreflightEndpointClients).mockReset();
  vi.mocked(clients.getSubmissionClient).mockReset();
  vi.mocked(clients.getWalletClient).mockReset();
  wallet.writeContract.mockReset();
  wallet.writeContract.mockResolvedValue(
    `0x${"11".repeat(32)}` as `0x${string}`,
  );
});

describe("newest preflight block wait", () => {
  it("waits for slow first heads before retrying a refused read", async () => {
    const servers = await Promise.all(
      [101, 103, 102].map((block) =>
        startRpcServer((method, params) => {
          if (method === "eth_blockNumber")
            return { result: `0x${block.toString(16)}`, delay: 1_200 };
          if (method === "eth_call" && params?.[1] === "latest")
            return rpcRefusal();
          if (method === "eth_call") return { result: orderResult };
          return { result: "0x" };
        }),
      ),
    );
    openServers.push(...servers);
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getPublicClient).mockReturnValue(rpcClients[0] as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );

    await expect(actionReadContract(call)).resolves.toBeTruthy();
  }, 8_000);

  it("waits for slow heads before a refused write recheck and sends once", async () => {
    const servers = await Promise.all(
      [201, 203, 202].map((block) =>
        startRpcServer((method, params) => {
          if (method === "eth_blockNumber")
            return { result: `0x${block.toString(16)}`, delay: 1_200 };
          if (method === "eth_call" && params?.[1] === "latest")
            return rpcRefusal();
          if (method === "eth_call" && params?.[1] === "0xcb")
            return { result: "0x" };
          if (method === "eth_estimateGas") return { result: "0x5208" };
          if (
            method === "eth_maxPriorityFeePerGas" ||
            method === "eth_gasPrice"
          )
            return { result: "0xa" };
          return { result: "0x" };
        }),
      ),
    );
    openServers.push(...servers);
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getWalletClient).mockResolvedValue(wallet as never);
    vi.mocked(clients.getSubmissionClient).mockReturnValue(
      rpcClients[0] as never,
    );
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );

    await writeContract(writeParams);
    expect(wallet.writeContract).toHaveBeenCalledTimes(1);
  }, 8_000);

  it("returns at 700 ms when one head answered and others hang", async () => {
    const servers = await Promise.all([
      startRpcServer((method, params) => {
        if (method === "eth_blockNumber")
          return { result: "0x12c", delay: 100 };
        if (method === "eth_call" && params?.[1] === "latest")
          return rpcRefusal();
        if (method === "eth_call") return { result: orderResult };
        return { result: "0x" };
      }),
      startRpcServer(() => ({ hang: true })),
      startRpcServer(() => ({ hang: true })),
    ]);
    openServers.push(...servers);
    const started = Date.now();
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getPublicClient).mockReturnValue(rpcClients[0] as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );

    await expect(actionReadContract(call)).resolves.toBeTruthy();
    expect(Date.now() - started).toBeGreaterThanOrEqual(650);
    expect(Date.now() - started).toBeLessThan(1_500);
  }, 5_000);

  it("returns as soon as all heads answer and chooses the highest", async () => {
    const servers = await Promise.all(
      [301, 305, 303].map((block, index) =>
        startRpcServer((method, params) => {
          if (method === "eth_blockNumber")
            return {
              result: `0x${block.toString(16)}`,
              delay: 50 + index * 60,
            };
          if (method === "eth_call" && params?.[1] === "latest")
            return rpcRefusal();
          if (method === "eth_call" && params?.[1] === "0x131")
            return { result: orderResult };
          return { result: "0x" };
        }),
      ),
    );
    openServers.push(...servers);
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getPublicClient).mockReturnValue(rpcClients[0] as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );

    await expect(actionReadContract(call)).resolves.toBeTruthy();
  }, 5_000);

  it("fails after 3 seconds when no head answers and no block was observed", async () => {
    const servers = await Promise.all([
      startRpcServer((method, params) => {
        if (method === "eth_call" && params?.[1] === "latest")
          return rpcRefusal();
        return { hang: true };
      }),
      startRpcServer(() => ({ hang: true })),
    ]);
    openServers.push(...servers);
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getPublicClient).mockReturnValue(rpcClients[0] as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );
    const started = Date.now();

    await expect(actionReadContract(call)).rejects.toThrow(
      /could not reach an RPC endpoint/,
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_900);
  }, 5_000);

  it("uses an observed block at 700 ms when every head hangs", async () => {
    recordObservedBlock(999n);
    const servers = await Promise.all([
      startRpcServer((method, params) => {
        if (method === "eth_call" && params?.[1] === "0x3e7")
          return { result: orderResult };
        return { hang: true };
      }),
      startRpcServer(() => ({ hang: true })),
    ]);
    openServers.push(...servers);
    const rpcClients = servers.map(({ client }) => client);
    vi.mocked(clients.getPublicClient).mockReturnValue(rpcClients[0] as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      rpcClients as never,
    );
    const started = Date.now();

    await expect(actionReadContract(call)).resolves.toBeTruthy();
    expect(Date.now() - started).toBeGreaterThanOrEqual(650);
    expect(Date.now() - started).toBeLessThan(1_500);
  }, 5_000);
});
