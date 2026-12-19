use chainflow_data_gateway::ChainflowDataGatewayClient;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = ChainflowDataGatewayClient::builder().build()?;
    let response = client.gateway().list_health().send().await?;
    println!("{}", std::str::from_utf8(&response)?.trim());
    Ok(())
}
