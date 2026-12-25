# @sidioralabs/paxeer-wallet

Use the wallet client to read Paxeer, integrate an embedded wallet with
Supabase authentication or expose an EIP-1193 provider. Public RPC reads work
without sign-in. Embedded operations require your wallet gateway and a user
session. Install React 18 or later only if you use the React hooks.

## Quickstart

Use Node.js 24 or later with ES modules. This example targets Paxeer v7.2.0,
chain ID 125. It calls `eth_chainId` once at the public RPC listed in
[docs/system/cli.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/system/cli.md).
It never signs or sends a transaction.

```sh
npm install @sidioralabs/paxeer-wallet@0.2.1
node node_modules/@sidioralabs/paxeer-wallet/examples/quickstart.mjs
```

```js
import { JsonRpcClient } from '@sidioralabs/paxeer-wallet';

const rpc = new JsonRpcClient({
  url: 'https://api1.mainnet-beta.paxeer.network', timeoutMs: 10000,
});
const chain = await rpc.call('eth_chainId');
if (chain !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain', Number(chain));
```

## API

Append the subpath to `@sidioralabs/paxeer-wallet`. Each entry includes TypeScript declarations.

| Entry | Calls |
| --- | --- |
| Root | `JsonRpcClient.call` reads one method. `EndpointClient.batch` groups requests and returns individual outcomes. |
| Root | `PaxeerWallet` takes `apiUrl`, `supabaseUrl` and `supabaseAnonKey`. Use `getSession` before `getWallet`. |
| `/provider` | `createGatewayProvider` takes a gateway URL, access token getter and confirmation callback. Review each signing request. |
| `/receipt` | `readSequencerReceipt` looks up a hash. `authenticateSequencerReceipt` verifies a receipt. |
| `/types` | `assertSendTxResponse` checks a gateway response. |
| `/owner` | `OwnerClient.list` lists agents for a signed-in owner. |
| `/agent-client` | `AgentClient.me` reads the agent profile. Keep agent secrets out of browser code. |
| `/react` | `usePaxeerWallet`, `useSession` and `useWallet` expose the client and session state. |

## Errors and pending operations

RPC calls reject with `JsonRpcError` for a node error or `JsonRpcTransportError`
for transport failures. Check `PaxeerWalletError.code` and `.status` on wallet
HTTP failures. Handle provider refusals with `GatewayProviderError`. A pending
send or a receipt timeout leaves the outcome unresolved. Keep the original
idempotency key and check the outcome before considering another send.

## Building from source

The published package includes the browser code it uses from the Apache-2.0
agent SDK. For a source build, run `npm ci --workspaces=false` and
`npm run build --workspaces=false` in `services/agent/sdk/typescript`, then
`pnpm install --ignore-workspace --frozen-lockfile` and `pnpm run build` in
`sdk/wallet`. See THIRD-PARTY-NOTICES for bundled library licenses.

## License

Apache-2.0. See LICENSE and NOTICE.
