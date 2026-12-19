<!-- Source: https://docs.paxeer.app/kits/metadata-sdk/ -->

# Token metadata

Check upload limits before preparing token media.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

The next release will include `metadata-sdk`. The current workspace manifest is private.

```
npm init -y
npm install metadata-sdk
```

## Quickstart

Use Node.js 22 in an empty directory. Save this as `check.mjs` and run `node check.mjs`.

```
import { METADATA_RESPONSE_LIMITS } from 'metadata-sdk'
console.log(METADATA_RESPONSE_LIMITS)
```

## Main calls

Create a client with `createMetadataClient`. Use `uploadMetadata` only after validating media and authorizing the upload.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/metadata-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
