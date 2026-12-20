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
| `/names` | Check `namesConfig` before `lookup`, `register` or `renew`. |
| `/connect` | `createConnectClient` handles sessions. `toApprovalRequest` prepares requests for review. |
| `/browser` | `createBrowserClient` manages sessions. `createFrameDecoder` handles frames. |
| `/agents` | `agentPlans` builds policy, creation and revocation plans and formats activity. |

## Errors

`parsePaymentUri` returns null for invalid links. Validators throw on malformed
values or excess precision. Catch rejected promises from clients. On
`SwapBuildStaleError`, obtain a new quote and ask for review again.

## License

Apache-2.0. See LICENSE and NOTICE.
