<!-- Source: https://docs.paxeer.app/kits/typescript/ -->

# Platform for TypeScript

Prepare an idempotent operation for the Human API.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `@sidiora/layerx-sdk`.

```
npm init -y
npm install @sidiora/layerx-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { idempotencyKey } from '@sidiora/layerx-sdk'
console.log(idempotencyKey('checkout-125'))
```

## Main calls

Use a unique key per operation and reuse it on retries. `ProductionClient.human` sends requests through a configured transport. `JsonRpcClient` handles node methods.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/agent/sdk/typescript`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
