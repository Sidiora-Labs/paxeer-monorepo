<!-- Source: https://docs.paxeer.app/kits/cosmos/ -->

# Cosmos client

Encode native messages and query REST services from JavaScript.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Use the following commands after the next release.

```
npm init -y
npm install @pax-js/cosmos@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { Encoder } from '@pax-js/cosmos/encoding'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
const coin = Encoder.cosmos.base.v1beta1.Coin
const bytes = coin.encode(coin.create({ denom: 'upax', amount: '1' })).finish()
console.log(Number(result), coin.decode(bytes))
```

## Source

See `sdk/js` for the package, examples and changelog.
