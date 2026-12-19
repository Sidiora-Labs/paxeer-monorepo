<!-- Source: https://docs.paxeer.app/kits/contracts/ -->

# Chain contracts

Inspect Solidity interfaces and compile chain contracts locally.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Use the following commands after the next release.

```
npm init -y
npm install pax-chain@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { chainId, precompiles } from 'pax-chain'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
console.log(chainId, precompiles.bank.address, precompiles.bank.abi.length)
```

## Source

See `contracts` for the package, examples and changelog.
