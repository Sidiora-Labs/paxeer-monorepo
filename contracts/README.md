# @sidioralabs/pax-chain

Use these JSON interfaces and reserved addresses to make EVM calls and decode logs on Paxeer v7.2.0, chain 125. The package has no runtime dependencies. The [contracts workspace](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/contracts/WORKSPACE.md) contains the Solidity sources and deployment tools.

    npm install @sidioralabs/pax-chain

Save as `quickstart.mjs` and run `node quickstart.mjs` on Node 22. The endpoint comes from `docs/readme/PUBLIC-RPC.md`.

```js
import { chainId, precompiles } from '@sidioralabs/pax-chain'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
console.log(chainId, precompiles.bank.address, precompiles.bank.abi.length)
```

| Export | Use |
| --- | --- |
| `chainId` | Compare with the connected EVM chain ID before making calls. |
| `precompiles.bank.address` | Use this address as the call target. |
| `precompiles.bank.abi` | Pass this ABI array to your EVM client. |
| `Object.keys(precompiles)` | List all 24 interfaces, including perps, launchpad and spot. |

Addresses follow `contracts/address-inventory.md`. Activation depends on the node and height. Operator deployments and retired or retiring rails are excluded. Unknown names return undefined. Handle transport errors, empty return data and reverts in your EVM client.

Apache-2.0. See LICENSE and NOTICE.
