<!-- Source: https://docs.paxeer.app/kits/sidiora-launchpad-v3/ -->

# Contract client v3

Inspect the factory ABI and connect to a verified deployment.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `sidiora-launchpad-v3`. The current workspace manifest is private.

```
npm init -y
npm install sidiora-launchpad-v3
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { factoryAbi } from 'sidiora-launchpad-v3'
console.log(factoryAbi.length)
```

## Main calls

`deploymentFromManifest` reads deployment data. Use `validateDeployment` before `createLaunchpadClient` with a viem public client.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/sidiora-launchpad-v3`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
