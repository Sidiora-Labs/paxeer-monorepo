# LayerX for Next.js

Next.js App Router services can protect a resource with x402, handle signed webhooks and check client bundles for leaked server configuration. Use Node.js 22.18 or later and ES modules with Paxeer X v7.2.0 (chain 125).

## Quickstart

```sh
npm install @sidioralabs/layerx-next@0.1.0
```

Save this as `quickstart.mjs` and run `node quickstart.mjs`. It reads `eth_chainId` once from the public endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md) and checks for `0x7d`. The example calls a GET handler in memory and checks the public response for a declared secret name. Expect an empty findings array. The scan also works without Next.js installed.

```js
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
```

## Server API

| Call | Use |
| --- | --- |
| `assertNoPublishedSecrets(env)` | Reject secrets exposed through public variables. |
| `readDeclaredConfig(env)` | Parse the offer and receipt trust settings. |
| `mountLayerX(options)` | Create resource and webhook routes. |
| `mountLayerXOnRequest(factory)` | Defer server configuration until a request arrives. |
| `createLayerXResourceRoute(options)` | Create GET and POST handlers. |
| `createLayerXWebhookRoute(options)` | Create the webhook POST handler. |
| `scanBundleArtifacts(request)` from `/scan` | Return findings with artifact paths and offsets. |

Use the Node.js runtime with Next.js 14 or later. See [the shared mount](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/integrations/next/example/lib/layerx.js) and export the resource and webhook handlers from separate route files. Use durable fulfillment and delivery stores across workers. Configuration errors throw `LayerXIntegrationError` with a `code`. Missing payment returns HTTP 402. After building, run `npx layerx-scan-bundle .next/static`. Treat a nonzero exit as a failed check.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
