<!-- Source: https://docs.paxeer.app/kits/candles-sdk/ -->

# Candles

Choose a supported chart resolution before requesting history.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `candles-sdk`. The current workspace manifest is private.

```
npm init -y
npm install candles-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { supportedResolutions } from 'candles-sdk'
console.log(supportedResolutions.includes('15'))
```

## Main calls

Configure the chart service URL. Use `getSymbol` to resolve a market and `getHistory` to request bars.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/candles-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
