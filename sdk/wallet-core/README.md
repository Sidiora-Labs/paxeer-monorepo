# @sidioralabs/paxeer-wallet-core

Build a wallet UI with payment validation, approval checks, contacts and swap
planning. Import the subpath you need. The root has no named exports. Your app
supplies storage, network clients and any signing provider.

## Quickstart

Use Node.js 24 or later with ES modules. This example targets Paxeer v7.2.0,
chain ID 125. It calls `eth_chainId` once at the public RPC listed in
[docs/system/cli.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/system/cli.md).
It never signs or sends a transaction.

```sh
npm install @sidioralabs/paxeer-wallet-core@0.1.0
node node_modules/@sidioralabs/paxeer-wallet-core/examples/quickstart.mjs
```

```js
import { validateTokenAmount } from '@sidioralabs/paxeer-wallet-core/payment';

const response = await fetch('https://api1.mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain 125, atomic units:', validateTokenAmount('1.25', 18).toString());
```

## API

Append the subpath to `@sidioralabs/paxeer-wallet-core`. Each entry includes TypeScript declarations.

| Entry | Calls |
| --- | --- |
| `/payment` | `parsePaymentUri`, `buildPaymentUri` and `validateSend` handle payment links and amounts. |
| `/approval` | `approvalFacts` extracts review data. `takeReviewed` consumes a matching `registerReviewed` entry once. |
| `/contacts` | `createContacts(store)` uses your store's get and set methods. |
| `/swap` | Supply `configureSwapPorts` and `setSwapNetwork` before `quoteRoutes` and `buildSwap`. Review before calling `executeSwap`. |
| `/names` | Use `getNamesState` before offering writes. |
| `/connect` | `createConnectClient` handles sessions. `toApprovalRequest` prepares requests for review. |
| `/browser` | `createBrowserClient` manages sessions. `createFrameDecoder` handles frames. |
| `/agents` | `agentPlans` builds policy, creation and revocation plans and formats activity. |

## Native names on chain 125

`namesConfig()` defaults the controller, public resolver and reverse registrar to
`0x0000000000000000000000000000000000001028`. A complete set of three addresses
overrides the defaults. A partial or invalid override disables the group.

Use `createNamesClient(ports).getNamesState()` to distinguish `inactive` (no
names on this network yet), `paused` and `active`. Pass a provider and a node
hash to also detect `resolver_elsewhere`. For resolution use `resolveNameAddress`,
`resolvePrimaryName` (requires forward confirmation) and `getWebsite`. They accept
the native or unset resolver. Indexer queries return metadata only. Use the
names kit 0.2.0 to prove a live site before serving it. Version 0.1.0 can
return stale digests indefinitely for subnames after a sale or expiry.

`getRegistrationLimits()` returns min and max seconds. A year is 365 days.
A zero quote is free. Registration and renewal builders check both limits
again before signing. During a pause, names can still pass the end of grace
and be taken afterwards. Governance can reserve them during the pause with
`setReserved` and register them again for their owners afterwards.

Show the notice from `nameReviews` before signing. With `buildSetApprovalForAll`
the operator may move all your names. With `buildSetRecordsApprovalForAll`
the operator may change where your names lead and pay to. Transfers clear
records and end subnames. Both builders take the provider, account, operator
and a boolean (false revokes) on the bound `createNameBuilder(ports)`.
On nodes that reserve pending nonce reads for a sequencer, builders check
the latest confirmed nonce instead. Wait for confirmation before another
write from that account on such a node.
Handle `NameStateError.state` for preflight refusals and use
`decodeNameError(error)` for reverted calls. Unknown errors return null.

## Errors

`parsePaymentUri` returns null for invalid links. Validators throw on malformed
values or excess precision. Catch rejected promises from clients. On
`SwapBuildStaleError`, obtain a new quote and ask for review again.

## License

Apache-2.0. See LICENSE and NOTICE.
