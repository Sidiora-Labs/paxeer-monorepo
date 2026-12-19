<!-- Source: https://docs.paxeer.app/kits/program-rust/ -->

# Programs in Rust

Represent program amounts exactly with checked integer arithmetic.

[SDKs and tools](https://docs.paxeer.app/kits) / Programs

## Install

Publication is planned for the next release of `layerx-program-sdk`.

```
cargo new demo
cd demo
cargo add layerx-program-sdk
```

## Quickstart

With a current stable Rust toolchain, replace `src/main.rs` with this example and run `cargo run`.

```
use layerx_program_sdk::Amount;
fn main() {
    let units = Amount::from_u128(125);
    assert_eq!(units.value(), 125);
}
```

## Main calls

Use `from_be_bytes` and `to_be_bytes` at the ABI boundary. See [Program workspace](https://docs.paxeer.app/program-workspace) to build a guest.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `programs/sdk/rust`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
