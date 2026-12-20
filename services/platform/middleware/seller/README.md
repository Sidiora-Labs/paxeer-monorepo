# @sidioralabs/layerx-seller-middleware

Use this middleware in an HTTP service to request x402 payments and gate fulfillment on verified receipts. Supply your own settlement authority, trusted keys and durable fulfillment store.

## Install

Use Node.js 22 or later.

```sh
npm install @sidioralabs/layerx-seller-middleware@0.1.0 @sidioralabs/layerx-sdk@0.1.0
```

## Read the network

Save this as `quickstart.mjs` and run `node quickstart.mjs`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```js
import { PxClient } from "@sidioralabs/layerx-sdk";
import { paymentCommitment } from "@sidioralabs/layerx-seller-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(paymentCommitment({ layerx: { commitment: "committed" } }));
```

## Main calls

| Call | Purpose |
| --- | --- |
| `SellerMiddleware.paymentRequired()` | Build the 402 challenge. |
| `SellerMiddleware.handle` | Check payment and decide whether to fulfill the request. |
| `paymentCommitment(extra)` | Read the required evidence level. |
| `verifyPaymentReceipt` | Check payment facts against a receipt and trusted keys. |
| `VerifiedWebhookConsumer.consume` | Check webhook authenticity and replay state. |

Inspect the decision's `kind` before serving a resource. Catch `MiddlewareError` and inspect `code`. Resolve an unknown fulfillment outcome before trying again.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/seller/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/seller/NOTICE).
