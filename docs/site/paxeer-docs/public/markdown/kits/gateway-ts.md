<!-- Source: https://docs.paxeer.app/kits/gateway-ts/ -->

# Chainflow for TypeScript

Inspect gateway resources for market data and price feeds.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Publication is planned for the next release of `@sidioralabs/chainflow-data-gateway`.

```
npm init -y
npm install @sidioralabs/chainflow-data-gateway
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway'
const client = new ChainflowDataGateway({ restAPIKey: '', wsMintKey: null, wsToken: null })
console.log(typeof client.gateway.listHealth)
```

## Main calls

The empty key is for offline inspection only. For `gateway.listHealth()` use a server-side REST credential. Streaming uses separate WebSocket authorization.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/chainflow/typescript`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
