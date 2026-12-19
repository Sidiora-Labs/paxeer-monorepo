<!-- Source: https://docs.paxeer.app/kits/lint/ -->

# Program linter

Check a guest project and its compiled artifact against the program ABI.

[SDKs and tools](https://docs.paxeer.app/kits) / Command-line tools

## Install

Publication is planned for the next release of `layerx-program-lint`.

```
cargo install layerx-program-lint
```

## Quickstart

Use stable Rust. Print the ABI before choosing the version for a project.

```
layerx-program-lint --abi
```

## Main calls

Pass a project directory to check sources. Use `--abi-version` and `--artifact` to check a compiled guest.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `programs/sdk/rust/lint`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
