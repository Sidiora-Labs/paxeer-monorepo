# Paxeer program SDK for Rust

Build a `no_std` WebAssembly guest for Paxeer v7.2.0 (chain ID 125).
The SDK checks input bounds and provides integer amounts, capability checks
and typed host calls. On a development machine it can also generate client
bindings from a canonical interface.

## Build a program

Use Rust 1.91.1 with Cargo and rustup. In a new directory run these commands
once after the crate is published.

```sh
rustup target add wasm32-unknown-unknown
cargo init --lib --name guest --edition 2021
printf '\n[lib]\ncrate-type = ["cdylib"]\n' >> Cargo.toml
cargo add layerx-program-sdk@=0.1.0
```

Replace `src/lib.rs` with the bundled `examples/quickstart/guest.rs`.

```rust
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

Build with the same target flags as the programs workspace and strip debug
information so the linker can compress relocations.

```sh
RUSTFLAGS="-C target-feature=-reference-types -C link-arg=--compress-relocations -C strip=symbols" cargo build --release --target wasm32-unknown-unknown
```

The program is `target/wasm32-unknown-unknown/release/guest.wasm`.
It needs no host grants. Run this local smoke test with Node.js 22.

```sh
node -e 'const m = new WebAssembly.Module(require("node:fs").readFileSync("target/wasm32-unknown-unknown/release/guest.wasm")); console.log(new WebAssembly.Instance(m).exports.layerx_main(257n))'
```

Expect `1n`. No account, RPC connection or deployment is required. For
the node's ABI v1 checks, run `layerx-program-lint --abi-version 1 --artifact`
with the Wasm path using the [workspace lint](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/programs/sdk/rust/lint).
Neither step requires a separate wasm-tools installation.

## Main calls

| API | Purpose |
| --- | --- |
| `program!` | Export the integer handler as `layerx_main`. |
| `entrypoint!` | Export `layerx_reserve` and `layerx_call` for byte input. This example returns the input length. |
| `trap_on_panic!` | Turn a panic into a guest trap. Define once per guest. |
| `storage::read`, `receipt::read` | Read state or a receipt under a host grant. |
| `CapabilitySet::insert`, `call::invoke_with` | Select the authority a nested call may use. |
| `BindingGenerator::from_interface` | Parse an interface on the host for code generation. |

Guest operations return `Result`. Entry macros convert `ProgramError` to
a negative status. Check it before interpreting a result as data.
For build-time bindings set `LAYERX_INTERFACE_PATH`, `LAYERX_INTERFACE_DIGEST`
and `LAYERX_PROGRAM_CODE_HASH` together. A hash mismatch fails the build.
`LAYERX_BINDINGS_DIR` overrides Cargo's output directory.

Licensed under Apache-2.0. See LICENSE and NOTICE.
