<!-- Source: https://docs.paxeer.app/kits/users-sdk/ -->

# Public profiles

Look up public wallet profiles and manage watchlists in incipio.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `users-sdk`. The current workspace manifest is private.

```
npm init -y
npm install users-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { UsersHttpClient } from 'users-sdk'
console.log(typeof UsersHttpClient.prototype.getProfile)
```

## Main calls

Configure the users API base URL with `configure`. Pass a wallet address to `getProfile` or `getWatchlist`.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/users-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
