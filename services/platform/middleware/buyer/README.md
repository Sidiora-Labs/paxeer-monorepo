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

## Pay with PAX from an ordinary wallet

`WalletBuyer` pays an offer with one ordinary PAX transfer from the wallet that holds the money, and checks the network's signed receipt offline. These calls are in the source on `main` and come with the next package release.

```js
import { PaymentRpc } from "@sidioralabs/layerx-seller-middleware";
import { WalletBuyer } from "@sidioralabs/layerx-buyer-middleware";

const buyer = new WalletBuyer({
  wallet, // { address, signTransaction(transaction) } returns the raw signed transaction
  store, // { get, putIfAbsent, remove } on durable storage
  rpc: new PaymentRpc("https://api-mainnet-beta.paxeer.network/"),
  network: "eip155:125",
  maximumAmount: 2_000_000_000_000_000_000n,
  maximumFee: 1_000_000_000_000_000n,
});
const result = await buyer.fetch("https://shop.example/orders/1001", {}, "order-1001");
```

Both limits are in the smallest unit of PAX: 10^18 of them are one PAX.

| Result | What to do |
| --- | --- |
| `paid` | Read `response`. |
| `not-payment-required` | The shop asked for no payment. Read `response`. |
| `pending` | No signed receipt yet. Ask again with the same key. With `expired`, the offer has run out and the payment is not sent any more; it may have arrived before, so look at `txHash` before you order anew. |
| `refused` | The network's receipt says that the payment failed. The price was not paid. |
| `not-opened` | Paid, and the shop did not hand out the order. Ask again with the same key; it shows the same payment. |

Use one key for each order and keep it. The payment is stored before it is sent, so asking again with the same key never pays a second time. A new key pays again. The store must be durable: `putIfAbsent` returns the payment that is kept for the key, and a lost store means a lost order secret.

If another transaction of your wallet took the place of a pending payment, call `release(key, transactionHash)` with that other transaction. The key is freed only when the network's signed receipt proves it.

An offer is paid only while at least 60 seconds of its time are left, looked at again right before each sending. The shop decides about PAX that arrives late or twice; it does not come back by itself.

Without `receiptKeys` the buyer uses `networkReceiptKeys(network)`, the fixed keys that come with the kit. The seller package's guide explains how to add, retire or remove a key.

A `fetch` of your own in the configuration receives a `Request` object as its first value and options as its second. Pass both on. The method, body and headers of the first call are in the `Request`; the options of the paid call hold the headers with the payment.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/buyer/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/buyer/NOTICE).
