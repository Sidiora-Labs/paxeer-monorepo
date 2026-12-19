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
