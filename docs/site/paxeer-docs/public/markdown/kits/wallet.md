<!-- Source: https://docs.paxeer.app/kits/wallet/ -->

# Paxport wallet

Review EVM requests and access a signed-in wallet through Paxport.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

The next release will include `@paxeer/wallet`.

```
npm init -y
npm install @paxeer/wallet
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { PaxeerWallet } from '@paxeer/wallet'
console.log(typeof PaxeerWallet.prototype.reviewEvmTransaction)
```

## Main calls

Expect `function`. On a configured instance, call `getSession()` before `getWallet()`. Show the result of `reviewEvmTransaction()` to the user before requesting approval.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/wallet`. See `sdk/wallet/CHANGELOG.md` for the changelog and the directory history for individual changes.
