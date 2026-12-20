# Paying for things

```sh
npm install @sidioralabs/layerx-sdk @sidioralabs/layerx-buyer-middleware
```

The human payment service uses a quote, commit and journey flow. Direct EVM and agent submissions use their respective transaction APIs.

1. **Quote.** You say who is paying, who is being paid and how much. You get back what will actually happen: the mechanism, the fee estimate with its ceiling, when the money is expected to arrive, and whether any part of it is irreversible.
2. **Commit.** You turn exactly that quote into a journey, carrying an idempotency key you chose.
3. **Watch the journey.** The journey moves through stages and ends in a state. Every claim it makes carries an evidence reference behind it.

The TypeScript sample opens a client and commits a payment quote:

```js sample=first-payment-typescript
import { LayerXPaymentHttpTransport } from "@sidioralabs/layerx-buyer-middleware";
import { ProductionClient, SecretBytes, idempotencyKey } from "@sidioralabs/layerx-sdk";
export const openLayerX = (apiUrl, apiToken) => new ProductionClient(
  new LayerXPaymentHttpTransport({ baseUrl: apiUrl, bearerToken: new SecretBytes(new TextEncoder().encode(apiToken)) }));
export const pay = async (layerx, source, destination, money, paymentKey) => {
  const quote = await layerx.human("move.quote", { source, destination, money });
  return layerx.human("move.commit", { quote_id: quote.quote_id }, { idempotencyKey: idempotencyKey(paymentKey) });
};
```

## What the quote binds

The current `move.quote` implementation prepares a bank transfer, including its sender, recipient, amount, nonce, gas limits and expiry. `move.commit` checks the stored quote and its principal and wallet binding before signing. An expired quote is refused; a new quote requires a new review of its terms.

## Journey states

This vocabulary is fixed. A journey never reports a state outside it.

| State | Meaning |
|---|---|
| `getting-ready` | Accepted, preparing the legs |
| `sending` | At least one leg is in flight |
| `waiting-for-you` | Held for a human decision, with a deterministic expiry |
| `processing` | Submitted and awaiting the outcome |
| `still-checking` | The outcome is genuinely unknown and resolves by receipt lookup under your idempotency key |
| `done` | Settled, with a verified receipt or finality proof in the evidence |
| `done-finalised` | Retained API name for an outcome backed by the `committed` rung; block commit is finality |
| `refused` | Refused, naming who refused and whether any money left the account |

Two of those deserve attention. `refused` always carries a `refusal` record with `refused_by` and a `money_left` boolean, so you never have to guess whether a failed payment cost anything. `still-checking` is not a spinner - it is an honest statement that the outcome is not yet knowable, and every control that could duplicate the payment stays locked while it lasts. See [Retries and unknown outcomes](idempotency.md).

A receipt is final once its block is committed. `checkpoint-finalised` is also a retained API name for the `committed` rung; neither label adds another checkpoint or settlement step. `settlement-anchored` and `paxeer-finalised` are never reached on the merged network. The quote-and-commit service operation submits the payment; it does not itself prove a block commit.

## Evidence

A journey carries evidence references rather than raw protocol structures. A reference with class `layerx-receipt` points at a canonical receipt you can fetch and verify yourself; see [Receipts and verification](receipts.md).

For finality, use [Committed block evidence](https://docs.paxeer.app/checkpoints/): authenticate the block header and CometBFT commit, then verify transaction or state inclusion at the relevant height.

## Enforced by

| Capability | Layer | What that means here |
|---|---|---|
| Quote then commit | `service` | `layerx-human-service` enforces the ordering and the quote's expiry. It binds callers of that service. |
| Idempotent money moves | `service` | Committing the same key twice returns the original journey rather than paying twice. |
| Done means verified | `service` | A journey reaches `done` only against verified evidence. |
| Atomic settlement | `protocol` | Each leg applies completely or not at all, whatever happens above the protocol. |
| Replay refusal | `protocol` | Even if the service were bypassed, an already-applied activity cannot apply again. |
