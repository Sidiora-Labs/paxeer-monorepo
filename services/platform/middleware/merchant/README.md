# @sidioralabs/layerx-merchant-middleware

Shops use this middleware to quote carts from a catalog, track orders in a store and verify payment before releasing goods. Provide a catalog, order store, seller factory and resource URL builder.

## Install

Use Node.js 22 or later.

```sh
npm install @sidioralabs/layerx-merchant-middleware@0.1.0 @sidioralabs/layerx-sdk@0.1.0
```

## Read the network

Save this as `quickstart.mjs` and run `node quickstart.mjs`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```js
import { PxClient } from "@sidioralabs/layerx-sdk";
import { platform_mw_merchant } from "@sidioralabs/layerx-merchant-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(platform_mw_merchant());
```

## Main calls

| Call | Purpose |
| --- | --- |
| `platform_mw_merchant()` | Read the installed checkout capability. |
| `MerchantMiddleware.quote` | Validate a cart and compute a payment challenge. |
| `MerchantMiddleware.checkout` | Open or recover an order and handle payment. |
| `MerchantSettlementWebhooks.consume` | Process a signed delivery and check replay state. |

Catch `MerchantError` and inspect `code` for cart and order failures. Seller verification can raise `MiddlewareError`. Check order state before fulfillment.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/merchant/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/merchant/NOTICE).
