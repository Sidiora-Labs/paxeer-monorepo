<!-- Source: https://docs.paxeer.app/kits/stats-sdk/ -->

# Pool statistics

Read one or several pool summaries through the statistics service.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

The next release will include `stats-sdk`. The current workspace manifest is private.

```
npm init -y
npm install stats-sdk
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { StatsHttpClient } from 'stats-sdk'
console.log(typeof StatsHttpClient.prototype.getPoolStatsBatch)
```

## Main calls

Set the service URL with `configure`. Use `getPoolStats` for one address or `getPoolStatsBatch` for several.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/stats-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
