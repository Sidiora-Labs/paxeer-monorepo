# layerx-types

Shared Paxeer chain identifiers, protocol result codes and evidence types. Version 0.1.0 targets Paxeer v7.2.0 on chain 125.

## Install and read the chain ID

Use Rust 1.91.1 or later on Linux. In a Cargo binary project, add the crate
and the extra dependency for this example after publication.

```sh
cargo add layerx-types@0.1.0
cargo add serde_json@1
```

The example uses curl 7.82 or later for the network read.
The [public node list](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/platform/content/install.md)
gives the root URL for `eth_chainId`. Save this as `src/main.rs` and run
`cargo run`. Expect `Paxeer chain 125`. No wallet is needed.

```rust
const URL: &str = "https://api-mainnet-beta.paxeer.network/";

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let reply = std::process::Command::new("curl")
        .args([
            "-fsS",
            "--max-time",
            "15",
            "--json",
            r#"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#,
            URL,
        ])
        .output()?;
    if !reply.status.success() {
        return Err("node request failed".into());
    }
    let json: serde_json::Value = serde_json::from_slice(&reply.stdout)?;
    let id = json["result"].as_str().ok_or("missing chain ID")?;
    let chain = u64::from_str_radix(id.strip_prefix("0x").ok_or("invalid quantity")?, 16)?;
    assert_eq!(chain, layerx_types::chain::PAXEER_CHAIN_ID);
    println!("Paxeer chain {chain}");
    Ok(())
}
```

## Main calls

| API | Use |
| --- | --- |
| `chain::PAXEER_CHAIN_ID` | Compare the node with the supported network |
| `result::ResultCode::from_raw` | Keep even an unknown protocol code |
| `rung::Rung::from_name` | Parse an evidence rung |

An unknown code survives in ResultCode. Its known() method returns None.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues).
