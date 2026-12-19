<!-- Source: https://docs.paxeer.app/kits/cli/ -->

# Platform CLI

Inspect commands for accounts, receipts and program workspaces.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

This platform package has a separate release schedule. Check `tools/platform/cli` for availability before installing.

```
cargo install layerx-platform-cli
```

## Quickstart

Use a current stable Rust toolchain. Check the available options before creating any local state.

```
layerx --help
```

## Main calls

`layerx new` creates a workspace. `layerx receipt get` reads execution evidence.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `tools/platform/cli`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
