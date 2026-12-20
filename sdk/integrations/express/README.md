# LayerX for Express

Express services can mount an x402 challenge, release resources after receipt verification and receive signed webhooks. Use Node.js 22.18 or later and ES modules with Paxeer X v7.2.0 (chain 125).

## Quickstart

```sh
npm install @sidioralabs/layerx-express@0.1.0 express@5
```

Save this as `quickstart.mjs` and run `node quickstart.mjs`. It reads `eth_chainId` once from the public endpoint in [docs/readme/PUBLIC-RPC.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/readme/PUBLIC-RPC.md) and checks for `0x7d`. An ephemeral Express server returns the network and the purpose digest for the RPC URL. The digest identifies the offer URL and does not prove payment.

```js
import express from "express";
import { once } from "node:events";
import { assertNoPublishedSecrets, offerPurposeHash } from "@sidioralabs/layerx-express";

assertNoPublishedSecrets(process.env);
const rpc = "https://api-mainnet-beta.paxeer.network";
const response = await fetch(rpc, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== "0x7d") throw Error("Check Paxeer RPC");
const app = express();
app.get("/network", (_, res) => res.json({ network: "eip155:125", purpose: offerPurposeHash(rpc) }));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  console.log(await (await fetch(`http://127.0.0.1:${server.address().port}/network`)).json());
} finally {
  server.close();
}
```

## Server API

| Call | Use |
| --- | --- |
| `assertNoPublishedSecrets(env)` | Check browser-exposed variables before startup. |
| `offerPurposeHash(url)` | Derive the purpose digest from a resource URL. |
| `readDeclaredConfig(env)` | Validate server configuration and pinned keys. |
| `mountLayerX(router, options)` | Register both routes and return a mount with `destroy()`. |
| `layerXPaymentGate(runtime)` | Protect a resource route individually. |
| `layerXWebhookEndpoint(...)` | Handle raw signed deliveries. |

See [the Express service](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/sdk/integrations/express/example/index.mjs) for the resource, fulfillment, delivery and event handlers. Mount before JSON parsing so the webhook receives raw bytes. Use durable delivery and fulfillment stores across workers. Configuration errors throw `LayerXIntegrationError` with a `code`. Protocol errors use `MiddlewareError`. A request without proof receives HTTP 402 and an offer. Only release through the verified handler.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
