<!-- Source: https://docs.paxeer.app/kits/names-cli/ -->

# Names CLI

Check that a published site matches its registry entry.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Install

Publication is planned for the next release of `@paxeer/names-cli`.

```
npm install --global @paxeer/names-cli
```

## Quickstart

Use Node.js 24 or later. Set NAME to an existing registered name, BUCKET_URL to its public content origin and RESOLVER to its deployed resolver address. Set PAXEER_RPC_URL from [Connect to the network](https://docs.paxeer.app/connect).

```
paxnames verify --name "$NAME" --bucket-url "$BUCKET_URL" --rpc "$PAXEER_RPC_URL" --resolver "$RESOLVER"
```

## Main calls

`verify` checks the existing site. `publish` requires signing authority and write access.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `tools/names`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
