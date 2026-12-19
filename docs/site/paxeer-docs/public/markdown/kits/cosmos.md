<!-- Source: https://docs.paxeer.app/kits/cosmos/ -->

# Cosmos client

Encode native messages and query REST services from JavaScript.

[SDKs and tools](https://docs.paxeer.app/kits) / Chain and contracts

## Install

Publication is planned for the next release of `@pax-js/cosmos`. This checkout has no usable runtime entry point because the declared dist files are missing.

```
npm init -y
npm install @pax-js/cosmos
```

## Quickstart

After publication, check the REST exports with Node.js 22. A missing module means the build lacks generated files.

```
node --input-type=module -e "import('@pax-js/cosmos/rest').then(m => console.log(Object.keys(m)))"
```

## Main calls

The manifest maps `/types/*`, `/encoding` and `/rest` to generated modules. Check the subpath before building a client.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/js`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
