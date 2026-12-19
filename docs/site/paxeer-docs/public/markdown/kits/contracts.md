<!-- Source: https://docs.paxeer.app/kits/contracts/ -->

# Chain contracts

Inspect Solidity interfaces and compile chain contracts locally.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Publication is planned for the next release of `pax-chain`. The manifest points to a missing index.js, so use the source project for development.

```
npm install pax-chain
```

## Quickstart

In a separate empty directory with Git and Node.js, inspect the locked toolchain.

```
git clone --depth 1 https://github.com/Sidiora-Labs/paxeer-monorepo.git
cd paxeer-monorepo
cd contracts
npm ci
npx hardhat --version
```

## Main calls

Use `hardhat compile` to produce artifacts and `hardhat test` for local tests. See [the Hardhat guide](https://docs.paxeer.app/hardhat).

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `contracts`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
