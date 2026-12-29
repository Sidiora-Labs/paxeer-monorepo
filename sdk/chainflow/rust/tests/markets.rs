use chainflow_data_gateway::{MarketsListResponse, MarketsRetrieveResponse};
use serde_json::{Value, json};

#[test]
fn market_summaries_preserve_guarded_prices() {
    let legacy: MarketsListResponse = serde_json::from_str(include_str!("../../fixtures/markets/legacy.json")).unwrap();
    assert_eq!(legacy.markets.len(), 18);
    let unchanged = serde_json::to_vec(&legacy.markets[1..]).unwrap();
    let first = serde_json::to_value(&legacy.markets[0]).unwrap();
    assert!(first.get("price_status").is_none());
    assert_eq!(first["price"], 77173);

    for (body, status) in [
        (
            include_str!("../../fixtures/markets/unavailable.json"),
            Some("unavailable"),
        ),
        (include_str!("../../fixtures/markets/held.json"), Some("held")),
        (include_str!("../../fixtures/markets/future.json"), Some("under_review")),
        (include_str!("../../fixtures/markets/missing.json"), None),
    ] {
        let list: MarketsListResponse = serde_json::from_str(body).unwrap();
        assert_eq!(list.markets.len(), 18);
        assert_eq!(serde_json::to_vec(&list.markets[1..]).unwrap(), unchanged);
        let wire = serde_json::to_value(&list).unwrap();
        assert_eq!(wire["markets"][1]["change_24h"], 0);
        let row = &wire["markets"][0];
        assert_eq!(row.get("price_status").and_then(Value::as_str), status);
        match status {
            Some("unavailable") => {
                for key in [
                    "price",
                    "change_24h",
                    "perp_mark_price",
                    "perp_index_price",
                    "perp_basis_bps",
                ] {
                    assert_eq!(row.get(key), Some(&Value::Null), "{key}");
                }
            }
            None => assert_eq!(row.get("price"), Some(&Value::Null)),
            _ => assert_eq!(row["price"], first["price"]),
        }
        let original: Value = serde_json::from_str(body).unwrap();
        let single: MarketsRetrieveResponse =
            serde_json::from_value(json!({"ts": list.ts, "market": original["markets"][0]})).unwrap();
        assert_eq!(single.market, list.markets[0]);
        assert_eq!(serde_json::from_value::<MarketsListResponse>(wire).unwrap(), list);
    }
}

#[cfg(all(feature = "mock", feature = "tokio"))]
#[tokio::test]
async fn single_ticker_exposes_503_after_default_retries() {
    use chainflow_data_gateway::transport::{InstantSleep, MockTransport};
    use chainflow_data_gateway::{ChainflowDataGatewayClient, Error};

    let mock = MockTransport::new();
    for _ in 0..3 {
        mock.enqueue(503, "");
    }
    let client = ChainflowDataGatewayClient::builder()
        .base_url("http://mock.invalid")
        .transport(mock.clone())
        .sleeper(InstantSleep)
        .build()
        .unwrap();
    let result = client.markets().retrieve_ticker("BTC").send().await;
    assert!(matches!(result, Err(Error::Api(error)) if error.status == 503));
    assert_eq!(mock.requests().len(), 3);
}
