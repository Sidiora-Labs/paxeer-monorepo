<!-- Source: https://docs.paxeer.app/kits/sdk-v2/ -->

# Market SDK v2

Type-check a version two request before passing it to a transport.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `@kindle/sdk-v2`. This private package has a types-only entry point and no runtime calls.

```
npm init -y
npm install typescript @kindle/sdk-v2
```

## Quickstart

Use Node.js 22. Save as `check.mts` and run `npx tsc --noEmit --skipLibCheck --module nodenext check.mts`. Expect no errors.

```
import type { AccountExportRequest } from '@kindle/sdk-v2'
const input: AccountExportRequest = { format: 'json', includeMedia: false }
export { input }
```

## Main calls

`AccountExportRequest` constrains format and media selection. `AccountExportResponse` describes the result. Validate untrusted JSON separately.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/sdk-v2`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
