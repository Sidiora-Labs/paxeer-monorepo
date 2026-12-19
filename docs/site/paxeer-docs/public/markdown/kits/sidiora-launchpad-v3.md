<!-- Source: https://docs.paxeer.app/kits/sidiora-launchpad-v3/ -->

# Contract client v3

Inspect the factory ABI and connect to a verified deployment.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Use the following commands after the next release.

```
npm init -y
npm install sidiora-launchpad-v3@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import { connectIncipio } from 'sidiora-launchpad-v3';

const api = await connectIncipio();
const { items } = await api.coins(1);
console.log('chain', api.chainId, 'pools', items.length);
if (items.length) {
  const { poolAddress } = items[0];
  const coin = await api.coin(poolAddress);
  console.log('spotPriceUsdlRaw', coin.spotPriceUsdlRaw, coin.quality);
  console.log('trades', (await api.trades(poolAddress, 1)).items.length);
  const end = new Date();
  const bars = await api.candles(poolAddress, '1d', new Date(end.getTime() - 7 * 86400000), end, 1);
  console.log('candles', bars.items.length);
}
```

## Source

See `sdk/launchpad/packages/sidiora-launchpad-v3` for the package, examples and changelog.
