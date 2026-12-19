# layerx-client

Paxeer node JSON-RPC and hosted gateway clients for Rust applications. Version 0.1.0 targets Paxeer v7.2.0 on chain 125.

## Install and read the chain ID

Use Rust 1.91.1 or later on Linux. In a Cargo binary project, add the crate
and the extra dependency for this example after publication.

```sh
cargo add layerx-client@0.1.0
cargo add rustls-native-certs@0.8.4
```

The example uses the operating system certificate store.
The [public node list](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/docs/platform/content/install.md)
gives the root URL for `eth_chainId`. Save this as `src/main.rs` and run
`cargo run`. Expect `Paxeer chain 125`. No wallet is needed.

```rust
const URL: &str = "https://api-mainnet-beta.paxeer.network/";

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let store = rustls_native_certs::load_native_certs();
    let roots: Vec<&[u8]> = store.certs.iter().map(AsRef::as_ref).collect();
    let node = layerx_client::sequencer::SequencerEndpoint::new_node(URL, &roots)
        .map_err(|e| format!("{e:?}"))?;
    let chain = node.chain_id().map_err(|e| format!("{e:?}"))?;
    if chain != 125 {
        return Err("unexpected chain ID".into());
    }
    println!("Paxeer chain {chain}");
    Ok(())
}
```

## Main calls

| API | Use |
| --- | --- |
| `sequencer::SequencerEndpoint::new_node` | Validate the node root and supply trusted DER roots |
| `chain_id` | Read the EVM chain identifier |
| `block_number` | Read the head height |

SequencerError distinguishes endpoint, transport, RPC refusal and decoding failures. A head read alone gives no evidence of finality.

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues).
