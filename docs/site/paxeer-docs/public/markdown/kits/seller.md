<!-- Source: https://docs.paxeer.app/kits/seller/ -->

# Seller middleware

Release paid content only after checking payment evidence.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-seller-middleware`.

```
npm init -y
npm install @sidiora/layerx-seller-middleware
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_seller } from '@sidiora/layerx-seller-middleware'
console.log(platform_mw_seller())
```

## Main calls

`platform_mw_seller()` identifies the installed adapter. Use `SellerMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/seller`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
