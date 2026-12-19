<!-- Source: https://docs.paxeer.app/kits/gateway-rust/ -->

# Chainflow for Rust

Configure an asynchronous gateway client and retry policy.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Publication is planned for the next release of `chainflow-data-gateway`.

```
cargo new demo
cd demo
cargo add chainflow-data-gateway
```

## Quickstart

With a current stable Rust toolchain, replace `src/main.rs` with this example and run `cargo run`.

```
use chainflow_data_gateway::ChainflowDataGatewayClient;
fn main() {
    let _builder = ChainflowDataGatewayClient::builder().max_retries(0);
    println!("{}", chainflow_data_gateway::VERSION);
}
```

## Main calls

Set `rest_api_key` on the server before `build()`. Use `gateway().list_health().send().await` to check availability.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/chainflow/rust`. See `sdk/chainflow/rust/CHANGELOG.md` for the changelog and the directory history for individual changes.
