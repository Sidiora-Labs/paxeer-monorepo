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
