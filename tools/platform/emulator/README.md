# Paxeer emulator

Local Paxeer gateway emulator for program and wallet integration tests. Embed it in a Rust test harness or run it through the layerx command. Targets Paxeer v7.2.0, EVM chain ID 125.

## Install

After publication use `cargo add layerx-platform-emulator@0.1.0`. The crate exports a library. Set `LAYERX_CORE_DIR` to a matching v7.2.0 native SDK containing `include/layerx/` and `build/liblayerx.a`. You also need a C17 compiler, ar, OpenSSL and SQLite development libraries. In the source checkout the default build runs make at the repository root.

## Quickstart



```sh
layerx emulator up --help
```

Install the companion CLI first. This prints the required local startup options without opening a listener. The emulator does not connect to mainnet.

## API guide

| Call | Purpose |
| --- | --- |
| `run` | Serve until the process stops. |
| `run_until` | Drain requests when the shared shutdown flag is set. |

Both entry points return Result<(), String>. Invalid arguments, core startup and listener errors return Err.

[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/tools/platform/emulator) | [Issues](https://github.com/Sidiora-Labs/paxeer-monorepo/issues) | [Apache-2.0](LICENSE) | [Notices](NOTICE)
