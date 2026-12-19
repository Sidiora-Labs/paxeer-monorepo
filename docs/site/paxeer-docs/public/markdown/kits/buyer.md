<!-- Source: https://docs.paxeer.app/kits/buyer/ -->

# Buyer middleware

Evaluate payment offers and check receipt evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-buyer-middleware`.

```
npm init -y
npm install @sidiora/layerx-buyer-middleware
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_buyer } from '@sidiora/layerx-buyer-middleware'
console.log(platform_mw_buyer())
```

## Main calls

`platform_mw_buyer()` identifies the installed adapter. Use `BuyerMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/buyer`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
