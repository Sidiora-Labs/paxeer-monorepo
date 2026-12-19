<!-- Source: https://docs.paxeer.app/kits/indexer-sdk/ -->

# Trade indexer

Read recent trades for a pool through the indexer.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `indexer-sdk`. The current workspace manifest is private.

```
npm init -y
npm install indexer-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { HttpClient } from 'indexer-sdk'
console.log(typeof HttpClient.prototype.recentTrades)
```

## Main calls

Call `configure` on the client with the indexer base URL. Pass the pool address to `recentTrades`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/indexer-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
