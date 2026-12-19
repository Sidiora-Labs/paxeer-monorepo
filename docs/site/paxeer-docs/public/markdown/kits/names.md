<!-- Source: https://docs.paxeer.app/kits/names/ -->

# Paxeer Names

Normalize a name and derive its registry key without connecting a wallet.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Publication is planned for the next release of `@paxeer/names`.

```
npm init -y
npm install @paxeer/names
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { normalize, namehash } from '@paxeer/names'
const name = normalize('Alice.pax')
console.log(name, namehash(name))
```

## Main calls

`normalize` checks each label. `labelhash` hashes a single label. `namehash` combines labels into a registry key. Expect `alice.pax` and a 32-byte hex string.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/names`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
