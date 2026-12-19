<!-- Source: https://docs.paxeer.app/kits/gateway-ts/ -->

# Chainflow for TypeScript

Inspect gateway resources for market data and price feeds.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Use the following commands after the next release.

```
npm init -y
npm install @sidioralabs/chainflow-data-gateway@0.1.0
```

## Quickstart

Save as check.mjs and run node check.mjs with Node.js 22 or later.

```
import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';

const client = new ChainflowDataGateway();
console.log((await client.gateway.listHealth()).trim());
```

## Source

See `sdk/chainflow/typescript` for the package, examples and changelog.
