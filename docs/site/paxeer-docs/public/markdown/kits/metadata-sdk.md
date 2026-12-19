<!-- Source: https://docs.paxeer.app/kits/metadata-sdk/ -->

# Token metadata

Check response size limits before uploading token metadata.

[SDKs and tools](https://docs.paxeer.app/kits) / incipio

## Install

Publication is planned for the next release of `metadata-sdk`. The current workspace manifest is private.

```
npm init -y
npm install metadata-sdk
```

## Quickstart

With Node.js 22, save this in the installation directory as `check.mjs` and run `node check.mjs`.

```
import { METADATA_RESPONSE_LIMITS } from 'metadata-sdk'
console.log(METADATA_RESPONSE_LIMITS)
```

## Main calls

Create a client with `createMetadataClient`. Use `uploadMetadata` only after validating media and authorizing the upload.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/launchpad/packages/metadata-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
