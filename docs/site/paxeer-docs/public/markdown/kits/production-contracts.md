<!-- Source: https://docs.paxeer.app/kits/production-contracts/ -->

# API contracts

Validate an API payload against the version one schema.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `@kindle/production-contracts`. The current workspace manifest is private.

```
npm init -y
npm install @kindle/production-contracts
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { validateContract } from '@kindle/production-contracts'
console.log(validateContract('UInt256', '125'))
```

## Main calls

Expect true. `validateContract` returns a boolean for a known schema. `decodeContract` returns typed data or throws.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/production-contracts`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
