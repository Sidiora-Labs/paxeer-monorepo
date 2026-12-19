<!-- Source: https://docs.paxeer.app/kits/merchant/ -->

# Merchant middleware

Handle merchant checkout sessions and settlement webhooks.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Use the following commands after the next release.

```
npm init -y
npm install @sidiora/layerx-merchant-middleware@0.1.0 @sidiora/layerx-sdk@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { PxClient } from "@sidiora/layerx-sdk";
import { platform_mw_merchant } from "@sidiora/layerx-merchant-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(platform_mw_merchant());
```

## Source

See `services/platform/middleware/merchant` for the package, examples and changelog.
