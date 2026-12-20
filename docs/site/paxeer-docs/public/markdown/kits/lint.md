<!-- Source: https://docs.paxeer.app/kits/lint/ -->

# Program linter

Check a guest project and its compiled artifact against the program ABI.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Source build

Build `sidioralabs-layerx-program-lint` from source, in the monorepo at `programs/sdk/rust/lint`. Publication depends on the programs runtime and registry.

```
cargo test --manifest-path programs/sdk/rust/lint/Cargo.toml
```
