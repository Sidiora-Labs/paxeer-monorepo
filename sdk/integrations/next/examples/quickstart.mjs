import { assertNoPublishedSecrets } from "@sidioralabs/layerx-next";
import { scanBundleArtifacts } from "@sidioralabs/layerx-next/scan";

assertNoPublishedSecrets(process.env);
const rpc = "https://api-mainnet-beta.paxeer.network";
const response = await fetch(rpc, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== "0x7d") throw Error("Check Paxeer RPC");
export function GET() {
  return Response.json({ network: "eip155:125" });
}
const bytes = new Uint8Array(await GET().arrayBuffer());
const artifacts = [{ path: "network.json", bytes }];
const findings = scanBundleArtifacts({ artifacts, secretNames: ["LAYERX_TOKEN"], secretValues: [] });
console.log(new TextDecoder().decode(bytes), findings);
