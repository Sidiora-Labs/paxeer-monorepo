# sidioralabs-layerx-crypto

Signature verification, purpose commitments and optional local custody for Paxeer applications. Version 0.1.0 targets Paxeer v7.2.0 on chain 125.

## Install and read the chain ID

Use Rust 1.91.1 or later on Linux. In a Cargo binary project, add the crate
and the extra dependency for this example after publication.

```sh
cargo add sidioralabs-layerx-crypto@0.1.0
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
    if chain != 125 {
        return Err("unexpected chain ID".into());
    }
    let digest = layerx_crypto::purpose::purpose_commitment_v1(&format!("Read chain {chain}"))?;
    println!("Purpose commitment size {}", digest.len());
    println!("Paxeer chain {chain}");
    Ok(())
}
```

## Main calls

| API | Use |
| --- | --- |
| `purpose::purpose_commitment_v1` | Commit to nonempty purpose text |
| `ed25519::verify` | Check an Ed25519 signature |
| `secp256k1::evm_address` | Derive an address from a public key |

Empty text returns PurposeCommitmentError. Signature checks return VerifyError. The default custody feature needs OpenSSL development headers. Disable default features for verification alone.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues).
