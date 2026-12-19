<!-- Source: https://docs.paxeer.app/kits/next/ -->

# Next.js

Expose payment and webhook routes from a server application.

[SDKs and tools](https://docs.paxeer.app/kits) / Server and agent integrations

## Install

Publication is planned for the next release of `@sidiora/layerx-next`.

```
npm init -y
npm install @sidiora/layerx-next
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { WEBHOOK_TIMESTAMP_HEADER } from '@sidiora/layerx-next'
console.log(WEBHOOK_TIMESTAMP_HEADER)
```

## Main calls

Export handlers from `createLayerXResourceRoute` and `createLayerXWebhookRoute`. Keep credentials on the server.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/integrations/next`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
