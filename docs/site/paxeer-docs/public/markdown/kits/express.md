<!-- Source: https://docs.paxeer.app/kits/express/ -->

# Express

Protect Express resources with payment and webhook middleware.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Use the following commands after the next release.

```
npm init -y
npm install @sidiora/layerx-express@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import express from "express";
import { once } from "node:events";
import { assertNoPublishedSecrets, offerPurposeHash } from "@sidiora/layerx-express";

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

## Source

See `sdk/integrations/express` for the package, examples and changelog.
