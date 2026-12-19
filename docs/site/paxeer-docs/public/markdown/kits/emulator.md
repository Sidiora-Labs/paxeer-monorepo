<!-- Source: https://docs.paxeer.app/kits/emulator/ -->

# Local emulator

Explore the local environment without connecting to a live network.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `layerx-platform-emulator`. The emulator ships as a library in the CLI, with no standalone executable.

```
cargo install layerx-platform-cli
```

## Quickstart

Use a current stable Rust toolchain. Check the available options before creating any local state.

```
layerx emulator --help
```

## Main calls

`layerx emulator provision` prepares a local environment. `layerx emulator up` starts it. See [Local emulator](https://docs.paxeer.app/emulator) for options.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `tools/platform/emulator`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
