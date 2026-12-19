<!-- Source: https://docs.paxeer.app/kits/wallet-core/ -->

# Wallet core

Share contacts and approval models between wallet clients.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

Use the following commands after the next release.

```
npm init -y
npm install @paxeer/wallet-core@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 24 or later.

```
import { validateTokenAmount } from '@paxeer/wallet-core/payment';

const response = await fetch('https://api1.mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain 125, atomic units:', validateTokenAmount('1.25', 18).toString());
```

## Source

See `sdk/wallet-core` for the package, examples and changelog.
