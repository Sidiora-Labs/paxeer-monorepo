<!-- Source: https://docs.paxeer.app/kits/merchant/ -->

# Merchant middleware

Handle merchant checkout sessions and settlement webhooks.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-merchant-middleware`.

```
npm init -y
npm install @sidiora/layerx-merchant-middleware
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { platform_mw_merchant } from '@sidiora/layerx-merchant-middleware'
console.log(platform_mw_merchant())
```

## Main calls

`platform_mw_merchant()` identifies the installed adapter. Use `MerchantMiddleware` to connect your application transport.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/platform/middleware/merchant`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
