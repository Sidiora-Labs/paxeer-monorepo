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

## Take PAX from an ordinary wallet

A buyer can pay an offer with one ordinary PAX transfer from their wallet to yours. The transfer carries a 32-byte mark that ties it to the payer, your shop, the price, the resource URL and a secret of the buyer. The middleware checks the network's signed receipt and that mark offline, with the receipt keys that come with the kit. These calls are in the source on `main` and come with the next package release.

```js
import {
  DurableFulfillmentRepository, DurableOfferRepository, KeptOffer, PAX_ASSET, PaymentRpc,
  ReceiptPayloadAuthority, SellerMiddleware, ShopWallet, networkReceiptKeys, walletPayTo,
} from "@sidioralabs/layerx-seller-middleware";

const network = "eip155:125";
const shop = process.env.SHOP_ADDRESS;
const rpc = new PaymentRpc("https://api-mainnet-beta.paxeer.network/");
const receiptKeys = networkReceiptKeys(network);

const paymentRequired = {
  x402Version: 2,
  resource: { url: "https://shop.example/orders/1001" },
  accepts: [{
    scheme: "exact", network, amount: "1250000000000000000", asset: PAX_ASSET, payTo: walletPayTo(shop), maxTimeoutSeconds: 120,
    extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: "1830297600" } },
  }],
};

const middleware = new SellerMiddleware({
  paymentRequired,
  offer: await KeptOffer.open(new DurableOfferRepository("./offers"), paymentRequired),
  wallets: [await ShopWallet.open(rpc, network, shop)],
  receiptKeys,
  authority: new ReceiptPayloadAuthority(receiptKeys),
  fulfillments: new DurableFulfillmentRepository("./orders"),
});

// For each request, with the value of its PAYMENT-SIGNATURE header or undefined:
const decision = await middleware.handle("customer-1", undefined, async () => "the order");
console.log(decision.status, decision.kind);
```

`amount` is in the smallest unit of PAX: 10^18 of them are one PAX. `expiresAt` is in seconds since 1970. The shop's address must be an ordinary wallet, without a contract behind it. Give `handle` the same customer name when the same buyer asks again.

### One resource URL, one offer

The first offer kept for a resource URL stays for good. Another price, text, end date or wallet needs another URL. Use one URL for each order, or an end date far ahead for a resource that you sell many times.

The time in the network's signed receipt decides whether a payment was in time. A payment made before the end opens the order, also when it is shown later. One made at or after the end opens nothing.

Serve an order only when `kind` is `released`. If your release was interrupted, `handle` throws `fulfillment-outcome-unknown`: look whether the buyer has the order before you hand it out again.

### Late, double and other payments

PAX that has reached your wallet stays there. The middleware never sends any of it back; whether you hand out the order, refund it or ask the buyer is your decision. List what came in:

```js
import { DurableFulfillmentRepository, PaymentRpc, listWalletPayments, networkReceiptKeys } from "@sidioralabs/layerx-seller-middleware";

const network = "eip155:125";
const rpc = new PaymentRpc("https://api-mainnet-beta.paxeer.network/");
const { payments, others, unverified, nextBlock } = await listWalletPayments({
  rpc, network, shop: process.env.SHOP_ADDRESS, receiptKeys: networkReceiptKeys(network),
  fulfillments: new DurableFulfillmentRepository("./orders"),
  offers: [], // every offer you have made, also those that have ended
  fromBlock: BigInt(process.env.FROM_BLOCK),
});
for (const payment of payments) console.log(payment.state, payment.txHash, payment.from, payment.amount);
console.log(others, unverified, nextBlock);
```

| State | Meaning |
| --- | --- |
| `opened` | This payment opened an order. |
| `paid-twice` | The same order was already opened by the payment in `openedBy`. |
| `late` | Every offer at this price had ended when it was paid. |
| `other-form` | A plain transfer without the mark, or an older transaction type. It can never open an order. |
| `not-opened` | No order is recorded for it. The buyer may still show it, so ask before you refund it. If a release was interrupted, check that order first. |

`others` holds PAX that arrived in another way, for example through a contract. It is not worked out for a block in which your wallet itself sent something.

`unverified` names, by hash and block, each transaction sent directly to your wallet that has no signed receipt or whose receipt does not verify. It may hold a payment, and its amount may also stand in `others`. Look at it again: list its block alone with `fromBlock` and `toBlock`.

Run the list at least once an hour, keep `nextBlock` and use it as the next `fromBlock`. Public nodes keep older balances for a few hours only. The list throws when the node does not answer, so a list you receive names everything in its blocks. It ends 50 blocks before the newest one. Before you refund, write down the transaction hash, so that no payment is returned twice.

### Receipt keys

`networkReceiptKeys(network)` returns the fixed keys that may sign receipts on chain 125. Nothing is fetched, and a key named in a payment is never added to them. A second argument adds keys:

- New key: `networkReceiptKeys(network, [newKey])`, with a key you obtained from a source you trust.
- Key that has been retired: pass the same `keyId`, `publicKey` and `first_height` with its `last_height`. Receipts up to that height stay valid.
- Key that has been stolen: take it out altogether, because its holder could still sign receipts for older heights. Use `networkReceiptKeys(network).filter((key) => Buffer.from(key.keyId).toString("hex") !== stolenKeyId)`.

Give the same list to `receiptKeys`, to `ReceiptPayloadAuthority` and to `listWalletPayments`.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/seller/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/seller/NOTICE).
