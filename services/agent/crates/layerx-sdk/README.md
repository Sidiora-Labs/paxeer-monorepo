# layerx-sdk

Rust client for direct Paxeer node reads and daemon-mediated agent operations. Version 0.1.0 targets Paxeer v7.2.0 on chain 125.

## Install and read the chain ID

Use Rust 1.91.1 or later on Linux. In a Cargo binary project, add the crate
and the extra dependency for this example after publication.

```sh
cargo add layerx-sdk@0.1.0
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
    let client = layerx_sdk::Client::direct_node(URL, &roots).map_err(|e| format!("{e:?}"))?;
    let node = client.direct_node_client().ok_or("expected direct node")?;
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
| `Client::direct_node` | Use a node with trusted DER roots |
| `Client::daemon` | Select a local daemon and check its contract major |
| `Client::sign_external` | Pass signing material to an external signer |
| `GUARANTEES` | Inspect the SDK enforcement declarations |

SdkError reports configuration and contract errors. Direct reads return SequencerError. Keep the same idempotency key on retries and preserve Unknown until evidence resolves it.

## Compatibility

SDK 0.1.x uses Agent API 2.x, node interface 1.x and daemon 0.1.x.
The node interface major is independent of the network release. A hash
establishes submission. An authorized receipt establishes the receipted rung.
A verified validator commit at that height establishes the committed rung.
Approvals and daemon limits only apply through the daemon. Decoding a
portable-v2 export does not verify it. See the [compatibility guide](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/services/agent/sdk/COMPATIBILITY.md).

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues).
