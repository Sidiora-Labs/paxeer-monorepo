<!-- Source: https://docs.paxeer.app/kits/buyer/ -->

# Buyer middleware

Evaluate payment offers and check receipt evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

The next release will include `@sidiora/layerx-buyer-middleware`.

```
npm init -y
npm install @sidiora/layerx-buyer-middleware
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_buyer } from '@sidiora/layerx-buyer-middleware'
console.log(platform_mw_buyer())
```

## Main calls

`platform_mw_buyer()` identifies the installed adapter. Use `BuyerMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/buyer`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
