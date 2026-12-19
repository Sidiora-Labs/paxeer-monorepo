<!-- Source: https://docs.paxeer.app/kits/wallet/ -->

# Paxport wallet

Review EVM requests and access a signed-in wallet through Paxport.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

Publication is planned for the next release of `@paxeer/wallet`.

```
npm init -y
npm install @paxeer/wallet
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { PaxeerWallet } from '@paxeer/wallet'
console.log(typeof PaxeerWallet.prototype.reviewEvmTransaction)
```

## Main calls

Expect `function`. On a configured instance, call `getSession()` before `getWallet()`. Show the result of `reviewEvmTransaction()` to the user before requesting approval.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/wallet`. See `sdk/wallet/CHANGELOG.md` for the changelog and the directory history for individual changes.
