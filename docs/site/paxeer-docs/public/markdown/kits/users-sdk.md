<!-- Source: https://docs.paxeer.app/kits/users-sdk/ -->

# Public profiles

Look up wallet profiles and watchlists.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

The next release will include `users-sdk`. The current workspace manifest is private.

```
npm init -y
npm install users-sdk
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { UsersHttpClient } from 'users-sdk'
console.log(typeof UsersHttpClient.prototype.getProfile)
```

## Main calls

Configure the users API base URL with `configure`. Pass a wallet address to `getProfile` or `getWatchlist`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/users-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
