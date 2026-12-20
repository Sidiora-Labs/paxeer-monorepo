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
