<!-- Source: https://docs.paxeer.app/kits/program-rust/ -->

# Programs in Rust

Represent program amounts exactly with checked integer arithmetic.

[SDKs and tools](https://docs.paxeer.app/kits) / Programs

## Source build

Build `sidioralabs-layerx-program-sdk` from source, in the monorepo at `programs/sdk/rust`. The crate is being packaged for crates.io.

Start in the repository root.

```
rustup target add wasm32-unknown-unknown
cargo new --lib --edition 2021 guest
cd guest
cargo add --path ../programs/sdk/rust
```

## Quickstart

Set crate-type to ["cdylib"] under [lib] in Cargo.toml. Save as src/lib.rs.

```
#![no_std]

use layerx_program_sdk::{entrypoint, program, trap_on_panic, CallResult, ProgramError};

trap_on_panic!();
program!(low_byte);
entrypoint!(length);

fn low_byte(input: i64) -> Result<i64, ProgramError> {
    Ok(input & 255)
}

fn length(input: &[u8]) -> Result<CallResult, ProgramError> {
    // The SDK admits at most 1 MiB.
    CallResult::new(input.len() as u32)
}
```

```
cargo build --release --target wasm32-unknown-unknown
```

## Source

See `programs/sdk/rust` for the package, examples and changelog.
