<!-- Source: https://docs.paxeer.app/kits/typescript/ -->

# Platform for TypeScript

Prepare an idempotent operation for the Human API.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Use the following commands after the next release.

```
npm init -y
npm install @sidiora/layerx-sdk@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { PxClient } from "@sidiora/layerx-sdk";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
```

## Source

See `services/agent/sdk/typescript` for the package, examples and changelog.
