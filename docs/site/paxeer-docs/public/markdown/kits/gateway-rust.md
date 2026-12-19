<!-- Source: https://docs.paxeer.app/kits/gateway-rust/ -->

# Chainflow for Rust

Configure an asynchronous gateway client and retry policy.

[SDKs and tools](https://docs.paxeer.app/kits) / Chainflow data gateway

## Install

Use the following commands after the next release.

```
cargo new demo
cd demo
cargo add chainflow-data-gateway@=0.1.0
cargo add tokio --features macros,rt-multi-thread
```

## Quickstart

Save as src/main.rs and run cargo run.

```
use chainflow_data_gateway::ChainflowDataGatewayClient;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = ChainflowDataGatewayClient::builder().build()?;
    let response = client.gateway().list_health().send().await?;
    println!("{}", std::str::from_utf8(&response)?.trim());
    Ok(())
}
```

## Source

See `sdk/chainflow/rust` for the package, examples and changelog.
