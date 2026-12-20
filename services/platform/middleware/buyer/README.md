# @sidioralabs/layerx-buyer-middleware

Use this client middleware to read x402 offers, prepare payments and check the seller's settlement evidence. Configure a production transport and receipt trust before handling paid requests.

## Install

Use Node.js 22 or later.

```sh
npm install @sidioralabs/layerx-buyer-middleware@0.1.0 @sidioralabs/layerx-sdk@0.1.0
```

## Read the network

Save this as `quickstart.mjs` and run `node quickstart.mjs`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```js
import { PxClient } from "@sidioralabs/layerx-sdk";
import { evidenceRung } from "@sidioralabs/layerx-buyer-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(evidenceRung("receipt-verified"));
```

## Main calls

| Call | Purpose |
| --- | --- |
| `BuyerMiddleware.parseOffer` | Decode a payment challenge. |
| `BuyerMiddleware.prepare` | Prepare payment using a caller idempotency key. |
| `BuyerMiddleware.fetch` | Handle a paid HTTP exchange. |
| `BuyerMiddleware.captureSettlement` | Check returned payment evidence. |
| `evidenceRung(label)` | Normalize an evidence label without verifying it. |

Catch `MiddlewareError` from the seller package and inspect `code`. Transport failures can reject separately. Preserve the original idempotency key across retries.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/buyer/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/buyer/NOTICE).
