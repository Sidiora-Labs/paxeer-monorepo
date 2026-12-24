import { createServer } from "node:http";
import assert from "node:assert/strict";
import test from "node:test";

test(
  "the pinned client allows a real 3.5 second estimate once",
  async () => {
    const methods: string[] = [];
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body) as { method: string };
      methods.push(payload.method);
      if (payload.method === "eth_estimateGas")
        await new Promise((resolve) => setTimeout(resolve, 3_500));
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: payload.method === "eth_estimateGas" ? "0x5208" : "0x1",
        }),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      process.env.NEXT_PUBLIC_PAXEER_RPC_URLS = `http://127.0.0.1:${address.port}`;
      process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://gateway.example";
      const { getPreflightEndpointClients } =
        await import("../packages/paxeer-backend/src/core/viem/clients");
      const client = getPreflightEndpointClients()[0];
      const started = Date.now();
      const gas = await client.estimateContractGas({
        address: "0x0000000000000000000000000000000000000002",
        abi: [
          {
            type: "function",
            name: "placeOrder",
            stateMutability: "nonpayable",
            inputs: [],
            outputs: [],
          },
        ],
        functionName: "placeOrder",
        account: "0x0000000000000000000000000000000000000001",
      });

      assert.equal(gas, 21_000n);
      assert.ok(Date.now() - started >= 3_400);
      assert.ok(Date.now() - started < 7_500);
      assert.equal(
        methods.filter((method) => method === "eth_estimateGas").length,
        1,
      );
    } finally {
      delete process.env.NEXT_PUBLIC_PAXEER_RPC_URLS;
      delete process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
  { timeout: 10_000 },
);
