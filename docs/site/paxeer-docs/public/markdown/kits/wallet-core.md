<!-- Source: https://docs.paxeer.app/kits/wallet-core/ -->

# Wallet core

Share contacts and approval models between wallet clients.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

The next release will include `@paxeer/wallet-core`. Import a named subpath because the root module exports no values.

```
npm init -y
npm install @paxeer/wallet-core
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { createContacts } from '@paxeer/wallet-core/contacts'
console.log(typeof createContacts)
```

## Main calls

Pass a contacts store to `createContacts`. Use `hasContactChanges` to compare edited values before saving.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/wallet-core`. See `sdk/wallet-core/CHANGELOG.md` for the changelog and the directory history for individual changes.
