<!-- Source: https://docs.paxeer.app/kits/express/ -->

# Express

Protect Express resources with payment and webhook middleware.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-express`.

```
npm init -y
npm install @sidiora/layerx-express
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { WEBHOOK_ID_HEADER } from '@sidiora/layerx-express'
console.log(WEBHOOK_ID_HEADER)
```

## Main calls

Use `createLayerXMount` to prepare handlers and `mountLayerX` to register them with the router.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/express`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
