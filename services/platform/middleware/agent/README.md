# @sidioralabs/layerx-agent-middleware

Agent operators use this middleware to reserve budget, handle approval holds and verify payment receipts before accounting for a spend. Provide a signer, receipt resolver, trusted keys and one budget implementation.

## Install

Use Node.js 22 or later.

```sh
npm install @sidioralabs/layerx-agent-middleware@0.1.0 @sidioralabs/layerx-sdk@0.1.0
```

## Read the network

Save this as `quickstart.mjs` and run `node quickstart.mjs`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```js
import { PxClient } from "@sidioralabs/layerx-sdk";
import { platform_mw_agent } from "@sidioralabs/layerx-agent-middleware";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
console.log(platform_mw_agent());
```

## Main calls

| Call | Purpose |
| --- | --- |
| `platform_mw_agent()` | Read the installed middleware capability. |
| `AgentMiddleware.spend` | Request a spend within budget. |
| `AgentMiddleware.resume` | Resume tracking the original transaction and submission reference. |
| `verifyAgentPayment` | Verify evidence against requested payment terms. |
| `verifyCommittedAgentPayment` | Match evidence to a committed budget reservation. |

Branch on the result's `kind` for refusals and holds. Catch `AgentMiddlewareError` and inspect `code` for invalid inputs or verification failures. Resume an uncertain submission before considering a new spend.

For plain Asset 5 `payExact` calldata, optional read-only `AgentBudgetLedger.lookup({ tenant, idempotencyKey })` returns the prior reservation, returns `undefined` on a confirmed miss or throws on uncertainty. A miss or absent lookup gives `pay-exact-unavailable` before reserve. Use `resume` for a signed attempt.

## Compatibility

Paxeer X v7.2.0, chain ID 125. The middleware uses LayerX SDK 0.1.0 and x402 v2. The example reads the network and runs a local helper. It does not authorize or verify any payment.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/agent/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/platform/middleware/agent/NOTICE).
