# LayerX for agent frameworks

Server-side agents can expose spend, tracking and receipt verification tools through MCP, A2A and framework adapters. Use Node.js 22.18 or later and ES modules with Paxeer X v7.2.0 (chain 125).

## Quickstart

```sh
npm install @sidioralabs/layerx-agent-integrations@0.1.0
```

Save this as `quickstart.mjs` and run `node quickstart.mjs`. It reads `eth_chainId` once from the public endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md) and checks for `0x7d`. The local MCP discovery request uses only tool descriptions and an in-memory queue. This test double supports discovery only. No provider, signing key or tool execution is involved.

```js
import { LAYERX_TOOLS } from "@sidioralabs/layerx-agent-integrations";
import { LayerXMcpServer, VerifiedEventQueue } from "@sidioralabs/layerx-agent-integrations/mcp";

const rpc = "https://api-mainnet-beta.paxeer.network";
const response = await fetch(rpc, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== "0x7d") throw Error("Check Paxeer RPC");
const server = new LayerXMcpServer({
  integration: { tools: { definitions: LAYERX_TOOLS } },
  eventQueue: new VerifiedEventQueue(),
});
const reply = await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
console.log("eip155:125", reply.result.tools.map(tool => tool.name));
```

## Server API

| Call | Use |
| --- | --- |
| `LAYERX_TOOLS` | Inspect the three core input schemas. |
| `loadAgentServiceProviders(env)` | Load the configured signer, budget and receipt providers. |
| `createAgentIntegration(options)` | Create the tool executor and webhook gateway. |
| `tools.execute(name, input)` | Return an outcome with `ok` and either a result or refusal code. |
| `createMcpIntegration(options)` from `/mcp` | Create an MCP server and embedded client. |
| `createA2AIntegration(options)` from `/a2a` | Expose authenticated tasks with durable state. |

Other adapter entry points are `/openai`, `/anthropic`, `/langchain` and `/vercel-ai`. Use `layerx-mcp-server` for configured stdio sessions. See [the examples](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/integrations/agents/examples). For a local check send a single JSON-RPC `tools/list` line to either example with `--list-tools`. The full agent runtime can spend funds. Keep it separate from discovery.

Configuration failures throw `AgentIntegrationError` with a `code`. Check tool outcomes and JSON-RPC errors before using results. Never retry a refusal with a new idempotency key. Close MCP and call `destroy()` on the integration and providers when finished.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
