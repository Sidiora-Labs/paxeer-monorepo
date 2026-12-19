<!-- Source: https://docs.paxeer.app/kits/wallet/ -->

# Paxport wallet

Review EVM requests and access a signed-in wallet through Paxport.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

Use the following commands after the next release.

```
npm init -y
npm install @paxeer/wallet@0.2.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 24 or later.

```
import { JsonRpcClient } from '@paxeer/wallet';

const rpc = new JsonRpcClient({
  url: 'https://api1.mainnet-beta.paxeer.network', timeoutMs: 10000,
});
const chain = await rpc.call('eth_chainId');
if (chain !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain', Number(chain));
```

## Source

See `sdk/wallet` for the package, examples and changelog.
