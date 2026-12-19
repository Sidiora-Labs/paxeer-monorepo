<!-- Source: https://docs.paxeer.app/kits/seller/ -->

# Seller middleware

Gate paid content on verified payment evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

The next release will include `@sidiora/layerx-seller-middleware`.

```
npm init -y
npm install @sidiora/layerx-seller-middleware
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_seller } from '@sidiora/layerx-seller-middleware'
console.log(platform_mw_seller())
```

## Main calls

`platform_mw_seller()` identifies the installed adapter. Use `SellerMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/seller`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
