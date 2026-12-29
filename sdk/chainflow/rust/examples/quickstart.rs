use chainflow_data_gateway::ChainflowDataGatewayClient;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = ChainflowDataGatewayClient::from_env()?;
    let response = client.gateway().list_health().send().await?;
    println!("{}", std::str::from_utf8(&response)?.trim());
    if std::env::var("REST_API_KEY").is_ok_and(|key| !key.is_empty()) {
        let response = client.markets().list().send().await?;
        for row in response.markets {
            match row.price {
                Some(price) => println!("{} {price}", row.symbol),
                None => println!("{} price unavailable", row.symbol),
            }
        }
    }
    Ok(())
}
