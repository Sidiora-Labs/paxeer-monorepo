<!-- Source: https://docs.paxeer.app/kits/rust/ -->

# Platform for Rust

Select a registration tenant and prepare a node connection.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

Publication is planned for the next release of `layerx-sdk`.

```
cargo new demo
cd demo
cargo add layerx-sdk
```

## Quickstart

With a current stable Rust toolchain, replace `src/main.rs` with this example and run `cargo run`.

```
use layerx_sdk::register::TENANT;
fn main() { println!("{}", TENANT); }
```

## Main calls

`register::binding` prepares a registration digest. Use `RpcClient::connect_node` to connect and `get_balance` to read an account.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `services/agent/crates/layerx-sdk`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
