<!-- Source: https://docs.paxeer.app/kits/wallet-vault/ -->

# Wallet vault

Apply local PIN checks and retry delays in a wallet client.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

Publication is planned for the next release of `@paxeer/wallet-vault`.

```
npm init -y
npm install @paxeer/wallet-vault
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { pinWaitSeconds } from '@paxeer/wallet-vault'
console.log(pinWaitSeconds(0))
```

## Main calls

`isValidPin` checks the input format. `pinWaitSeconds` computes a delay from the failure count. Use `attemptPin` with persistent storage to enforce retries.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/wallet-vault`. See `sdk/wallet-vault/CHANGELOG.md` for the changelog and the directory history for individual changes.
