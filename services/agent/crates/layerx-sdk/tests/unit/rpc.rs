use super::*;
#[test]
fn register_method_and_params_are_the_ones_the_gateway_publishes() {
    let schema: Value = serde_json::from_str(include_str!(
        "../../../../../platform/hosted/gateway/openrpc.json"
    ))
    .unwrap_or_else(|error| panic!("{error}"));
    let methods = schema["methods"]
        .as_array()
        .unwrap_or_else(|| panic!("gateway schema lists no methods"));
    let served = methods
        .iter()
        .find(|entry| entry["name"] == REGISTER_METHOD)
        .unwrap_or_else(|| panic!("gateway does not publish {REGISTER_METHOD}"));
    assert!(!methods.iter().any(|entry| entry["name"] == "lx_register"));
    assert_eq!(served["paramStructure"], "by-position");
    let params = served["params"]
        .as_array()
        .unwrap_or_else(|| panic!("{REGISTER_METHOD} lists no params"));
    let names: Vec<&str> = params
        .iter()
        .map(|param| {
            param["name"]
                .as_str()
                .unwrap_or_else(|| panic!("published parameter name"))
        })
        .collect();
    assert_eq!(
        names,
        [
            "signer_public_key",
            "registration_signature",
            "email_or_verification_token"
        ]
    );
    let required: Vec<bool> = params
        .iter()
        .map(|param| {
            param["required"]
                .as_bool()
                .unwrap_or_else(|| panic!("published required flag"))
        })
        .collect();
    assert_eq!(required, [true, true, false]);
}

#[test]
fn wallet_account_vectors_preserve_native_and_token_namespaces() {
    assert_eq!(
        wallet_account("did:layerx:alice", [0; 32], [0; 32])
            .map(|id| encode_hex(&id))
            .ok()
            .as_deref(),
        Some("575498fd80da9b17115311af107ab11639acf474a69f944c9c9b1d0ea28ed205")
    );
    assert_eq!(
        wallet_account("did:layerx:alice", [0x11; 32], [0; 32])
            .map(|id| encode_hex(&id))
            .ok()
            .as_deref(),
        Some("c25ada37deae26ed54923dab01b56e9dded08b4ca710b0fd0b1d172f44404324")
    );
    assert!(wallet_account("did::alice", [0; 32], [0; 32]).is_err());
    assert!(RpcClient::connect("http://example.com", None).is_err());
    let url = format!("https://{}:{}@example.com", "user", "secret");
    assert!(RpcClient::connect(&url, None).is_err());
    assert!(RpcClient::connect_with_ca_der("https://127.0.0.1:1", None, &[]).is_err());
}

#[test]
fn response_correlation_and_errors_are_strict() {
    assert!(decode_response(&json!({"jsonrpc":"2.0","id":"1","result":{}}), "2").is_err());
    assert!(decode_response(
        &json!({"jsonrpc":"2.0","id":"1","result":{},"error":{}}),
        "1"
    )
    .is_err());
    assert!(matches!(
        decode_response(
            &json!({"jsonrpc":"2.0","id":"1","error":{"code":-32_005,"message":"Read unavailable","data":{"retry":1}}}),
            "1"
        ),
        Err(RpcError::Remote { code: -32_005, .. })
    ));
    assert_eq!(
        decode_response(
            &json!({"jsonrpc":"2.0","id":"1","result":{"state":"pending"}}),
            "1"
        )
        .ok(),
        Some(json!({"state":"pending"}))
    );
}
#[test]
fn a_faucet_request_names_a_did_and_a_real_signer_key() {
    let key = [0xab_u8; 32];
    assert_eq!(
        faucet_selector("did:layerx:alice", &key).ok(),
        Some(json!(["did:layerx:alice", encode_hex(&key)]))
    );
    for (did, key) in [
        ("did:layerx:alice", [0_u8; 32]),
        ("layerx:alice", key),
        ("did::alice", key),
        ("did:layerx:a b", key),
        ("did:layerx:../bob", key),
        ("", key),
    ] {
        assert!(
            matches!(
                faucet_selector(did, &key),
                Err(RpcError::InvalidRequest | RpcError::InvalidResponse)
            ),
            "{did} accepted"
        );
    }
}

#[test]
fn only_a_confirmed_funded_grant_becomes_a_faucet_value() {
    let document = json!({
        "funded": true,
        "funding_id": "ef".repeat(32),
        "transaction_id": "cd".repeat(32),
        "amount": "1000000",
        "network": "layerx-testnet",
    });
    let grant =
        FaucetGrant::try_from(document.clone()).unwrap_or_else(|error| panic!("{error:?}"));
    assert_eq!(grant.funding_id, "ef".repeat(32));
    assert_eq!(grant.transaction_id, "cd".repeat(32));
    assert_eq!(grant.amount, 1_000_000);
    assert_eq!(grant.network, "layerx-testnet");
    assert_eq!(
        grant.unverified_fields().get("funded"),
        Some(&Value::Bool(true))
    );
    assert_eq!(grant.into_value(), document);

    for incomplete in [
        json!({"funded": false, "funding_id": "ef", "transaction_id": "cd", "amount": "1", "network": "n"}),
        json!({"funded": "true", "funding_id": "ef", "transaction_id": "cd", "amount": "1", "network": "n"}),
        json!({"funding_id": "ef", "transaction_id": "cd", "amount": "1", "network": "n"}),
        json!({"funded": true, "transaction_id": "cd", "amount": "1", "network": "n"}),
        json!({"funded": true, "funding_id": "zz", "transaction_id": "cd", "amount": "1", "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "amount": "1", "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "amount": "0", "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "amount": "01", "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "amount": 1, "network": "n"}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "amount": "1", "network": ""}),
        json!({"funded": true, "funding_id": "ef", "transaction_id": "cd", "amount": "1"}),
        json!([]),
        Value::Null,
    ] {
        assert!(
            matches!(
                FaucetGrant::try_from(incomplete.clone()),
                Err(RpcError::InvalidResponse)
            ),
            "{incomplete}"
        );
    }
}

#[test]
fn fee_estimation_refuses_invalid_lengths_before_transport() {
    let rpc =
        RpcClient::connect("http://127.0.0.1:1", None).unwrap_or_else(|e| panic!("{e:?}"));
    assert!(matches!(
        rpc.send_raw_transaction(&[]),
        Err(RpcError::InvalidRequest)
    ));
    assert!(matches!(
        rpc.estimate_fee(&Eip1559Call {
            chain_id: 125,
            nonce: 0,
            max_priority_fee_per_gas: 1,
            max_fee_per_gas: 2,
            gas_limit: 21_000,
            to: [1; 20],
            data: vec![0; 524_289],
        }),
        Err(RpcError::InvalidRequest)
    ));
}
