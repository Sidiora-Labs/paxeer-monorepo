<!-- Source: https://docs.paxeer.app/kits/names/ -->

# Paxeer Names

Normalize a name and derive its registry key without connecting a wallet.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Use the following commands after the next release.

```
npm init -y
npm install @paxeer/names@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { namehash, contenthashSlot } from '@paxeer/names'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
console.log(Number(result), contenthashSlot(namehash('example.pax')))
```

## Source

See `sdk/names` for the package, examples and changelog.
