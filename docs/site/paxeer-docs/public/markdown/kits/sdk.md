<!-- Source: https://docs.paxeer.app/kits/sdk/ -->

# Market SDK

Check raw amounts before formatting them for display.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `@kindle/sdk`. The current workspace manifest is private.

```
npm init -y
npm install @kindle/sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { usdl6 } from '@kindle/sdk'
console.log(usdl6('1000000'))
```

## Main calls

`usdl6` validates raw USDL units. `pax18` tags PAX units. Use `displayAmount` to format them.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
