# @sidioralabs/paxeer-wallet-vault

Use this package for a device wallet that keeps encrypted records in IndexedDB.
Your application supplies Web Crypto, a clock and the host name. The example
derives a throwaway account in memory. Only the chain ID request leaves the
process. It prints no address, recovery phrase or key.

## Quickstart

Use Node.js 24 or later with ES modules. This example targets Paxeer v7.2.0,
chain ID 125. It calls `eth_chainId` once at the public RPC listed in
[docs/system/cli.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/system/cli.md).
It never signs or sends a transaction.

```sh
npm install @sidioralabs/paxeer-wallet-vault@0.1.1
node node_modules/@sidioralabs/paxeer-wallet-vault/examples/quickstart.mjs
```

```js
import { deriveAccount } from '@sidioralabs/paxeer-wallet-vault';

const response = await fetch('https://api1.mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');
const entropy = crypto.getRandomValues(new Uint8Array(16));
try {
  const address = await deriveAccount(entropy);
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Invalid address');
  console.log('Chain 125, local account derived');
} finally {
  entropy.fill(0);
}
```

## API

Append the subpath to `@sidioralabs/paxeer-wallet-vault`. Each entry includes TypeScript declarations.

| Entry | Calls |
| --- | --- |
| Root | `openVault({ indexedDB, crypto, clock: Date.now, hostname, chainId: 125 })` opens storage and restores any valid session. |
| Vault | `create`, `restore` and `importKey` add accounts. `accounts()` lists them. |
| Session | `unlock` accepts a PIN, passkey or external secret. Use `prove` for sensitive operations, `lock()` to lock and `close()` to release resources. |
| Provider | `provider(accountId, confirm)` creates a local provider. Supply read and fee ports at open time and require explicit consent for signing. |
| `/legacy` | `findLegacyWallet` locates earlier records. `withLegacyWallet` disposes of recovered secret buffers after your callback. |

## Errors and storage

Catch rejected promises and branch on `VaultError.code`. Account derivation
can throw `AccountError`. Missing RPC ports reject with `RPC_UNAVAILABLE`.
A session can survive a reload. Lock explicitly when leaving the wallet and
supply a broadcast channel for shared locking across tabs. Keep PINs, recovery
phrases and external secrets out of logs and application storage.

## License

Apache-2.0. See LICENSE and NOTICE.
