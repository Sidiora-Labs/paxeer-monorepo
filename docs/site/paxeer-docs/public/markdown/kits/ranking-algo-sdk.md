<!-- Source: https://docs.paxeer.app/kits/ranking-algo-sdk/ -->

# Rankings

Discover supported ranking categories for market lists.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `ranking-algo-sdk`. The current workspace manifest is private.

```
npm init -y
npm install ranking-algo-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { rankingCategories } from 'ranking-algo-sdk'
console.log(rankingCategories)
```

## Main calls

Call `configure` with the service URL before `getRankings`. Check the watermark for freshness.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/ranking-algo-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
