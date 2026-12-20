<!-- Source: https://docs.paxeer.app/kits/rust/ -->

# Platform for Rust

Select a registration tenant and prepare a node connection.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Source build

Build `sidioralabs-layerx-sdk` from source, in the monorepo at `services/agent/crates/layerx-sdk`. Publication depends on the programs runtime and registry.

```
cargo test --manifest-path services/agent/crates/layerx-sdk/Cargo.toml
```
