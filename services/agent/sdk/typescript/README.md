# @sidioralabs/layerx-sdk

Node.js and TypeScript applications use this SDK to read Paxeer state, call the Agent and Human APIs and verify receipts. The root export is ESM. The smaller `@sidioralabs/layerx-sdk/browser` entry exposes browser-compatible helpers.

## Install

Use Node.js 22 or later.

```sh
npm install @sidioralabs/layerx-sdk@0.1.0
```

## Read the network

Save this as `quickstart.mjs` and run `node quickstart.mjs`.
The public root in [docs/wiki/PublicRpc.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/wiki/PublicRpc.md) accepts `eth_chainId` without a key.
Expect `Paxeer X 125` on the first line.

```js
import { PxClient } from "@sidioralabs/layerx-sdk";

const client = new PxClient({ endpoint: "https://api-mainnet-beta.paxeer.network" });
const chainId = await client.getChainId();
if (chainId !== 125n) throw new Error("Unexpected chain");
console.log("Paxeer X", String(chainId));
```

## Main calls

| Call | Purpose |
| --- | --- |
| `PxClient.getChainId()` | Read the EVM chain ID as a bigint. |
| `PxClient.getNetwork()` | Read chain ID and observed heights. |
| `PxClient.getBalances(account)` | Read balances across assets. |
| `Client.call(operation, request)` | Call an Agent operation through your configured transport. |
| `Client.approvalList(request)` | List decisions awaiting review. |
| `parseAmount(text)` | Parse a canonical unsigned decimal into a bigint. |
| `verifySequencerReceipt` | Check a receipt with independently trusted keys. |

Await requests inside `try/catch`. Transport and decoding failures reject the promise. `PlatformSdkError.code` identifies production client failures. Invalid amounts throw `RangeError`.

## Compatibility

Paxeer X v7.2.0, chain ID 125. [SDK compatibility](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/COMPATIBILITY.md) covers contract 2.x, node interface 1.x and daemon 0.1.x.
An observed height or a transaction hash alone cannot prove settlement.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/typescript/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/typescript/NOTICE).
