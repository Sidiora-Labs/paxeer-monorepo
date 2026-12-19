<!-- Source: https://docs.paxeer.app/kits/merchant/ -->

# Merchant middleware

Handle checkout sessions and settlement webhooks.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

The next release will include `@sidiora/layerx-merchant-middleware`.

```
npm init -y
npm install @sidiora/layerx-merchant-middleware
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_merchant } from '@sidiora/layerx-merchant-middleware'
console.log(platform_mw_merchant())
```

## Main calls

`platform_mw_merchant()` identifies the installed adapter. Use `MerchantMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/merchant`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
