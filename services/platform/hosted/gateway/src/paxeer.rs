//! Native Paxeer JSON-RPC relay and hosted `px_*` chain reads.
//!
//! Account selectors resolve through the native address-binding precompile;
//! balances and assets come from the bank, ledger and token contracts on that same chain.
//! Public reads share one budget and return node evidence or an explicit
//! refusal. Retired `lx_*` methods have no backend dispatch path.

use super::{public_reads, Config};
use layerx_platform_gateway::evm;
use layerx_platform_gateway::http::OutboundRequest;
use serde_json::{json, Map, Value};

#[allow(
    unused,
    clippy::all,
    clippy::pedantic,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::float_arithmetic,
    clippy::lossy_float_literal
)]
#[path = "../../../../../tools/platform/cli/src/wallet_gateway.rs"]
mod wallet_contract;

/// Assets joined per `px_listAssets` answer.
const MAX_JOINED_ASSETS: usize = wallet_contract::ASSET_PAGE_LIMIT;

/// Paxeer RPC names the relay may fail over across.
const MIN_ENDPOINTS: usize = 2;
const MAX_ENDPOINTS: usize = 8;

pub(super) fn configured_endpoint() -> Result<Option<Vec<super::Endpoint>>, String> {
    let Ok(value) = std::env::var("LAYERX_GATEWAY_PAXEER_RPC_URLS") else {
        return Ok(None);
    };
    parse_endpoints(&value).map(Some)
}

fn parse_endpoints(value: &str) -> Result<Vec<super::Endpoint>, String> {
    let urls: Vec<String> = serde_json::from_str(value)
        .map_err(|_| "LAYERX_GATEWAY_PAXEER_RPC_URLS must be a JSON array".to_owned())?;
    if !(MIN_ENDPOINTS..=MAX_ENDPOINTS).contains(&urls.len()) {
        return Err(
            "LAYERX_GATEWAY_PAXEER_RPC_URLS must hold two to eight Paxeer RPC urls".to_owned(),
        );
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut endpoints = Vec::with_capacity(urls.len());
    for url in urls {
        let endpoint = super::Endpoint::parse(&url)
            .map_err(|error| format!("LAYERX_GATEWAY_PAXEER_RPC_URLS entry is invalid: {error}"))?;
        if !seen.insert((
            endpoint.host.clone(),
            endpoint.port,
            endpoint.base_path.clone(),
        )) {
            return Err("LAYERX_GATEWAY_PAXEER_RPC_URLS entries must be distinct".to_owned());
        }
        endpoints.push(endpoint);
    }
    Ok(endpoints)
}

/// The request path appended to an endpoint's base path: a configured base
/// path such as `/rpc` is posted to exactly, a bare root is posted to `/`.
fn rpc_path(endpoint: &super::Endpoint) -> &str {
    if endpoint.base_path.is_empty() {
        "/"
    } else {
        &endpoint.base_path
    }
}

pub(super) fn unconfigured(id: &Value) -> Value {
    let mut refusal = super::rpc::error(id, -32001, "Paxeer endpoint not configured");
    refusal["error"]["data"] = json!({"code": "paxeer_rpc_not_configured"});
    refusal
}

pub(super) fn unavailable(id: &Value, code: &str) -> Value {
    let mut refusal = super::rpc::error(id, -32001, "Paxeer read unavailable");
    refusal["error"]["data"] = json!({"code": code});
    refusal
}

/// One Paxeer JSON-RPC exchange: [`node`] over the configured endpoints.
pub(super) type Node<'a> = dyn FnMut(&Value) -> Result<Value, &'static str> + 'a;

/// Sends one JSON-RPC request to the Paxeer nodes in their configured order
/// and returns the answer document of the first one that answers 200 without
/// a transport failure, unchanged. Every skipped node is reported on stderr.
pub(super) fn node(config: &Config, request: &Value) -> Result<Value, &'static str> {
    if config.paxeer.is_none() {
        return Err("paxeer_rpc_not_configured");
    }
    if !public_reads::consume_read(&config.read_windows) {
        return Err("public_read_rate_limit");
    }
    node_unmetered(config, request)
}

pub(super) fn node_unmetered(config: &Config, request: &Value) -> Result<Value, &'static str> {
    node_before(config, request, None)
}

fn check_deadline(deadline: Option<std::time::Instant>) -> Result<(), &'static str> {
    if deadline.is_some_and(|deadline| std::time::Instant::now() >= deadline) {
        Err("asset_list_deadline_exceeded")
    } else {
        Ok(())
    }
}

fn node_before(
    config: &Config,
    request: &Value,
    deadline: Option<std::time::Instant>,
) -> Result<Value, &'static str> {
    let Some(endpoints) = &config.paxeer else {
        return Err("paxeer_rpc_not_configured");
    };
    let body = serde_json::to_vec(request).map_err(|_| "invalid_paxeer_request")?;
    let mut failure = "paxeer_unreachable";
    let mut answered = None;
    for endpoint in endpoints {
        check_deadline(deadline)?;
        let path = rpc_path(endpoint);
        let mut target = endpoint.clone();
        target.base_path.clear();
        let identity_body =
            br#"{"jsonrpc":"2.0","id":"route-network","method":"eth_chainId","params":[]}"#;
        let identity = config.client.request_unauthenticated(
            &target,
            &OutboundRequest {
                method: "POST",
                path,
                idempotency: None,
                content_type: "application/json",
                body: identity_body,
            },
        );
        check_deadline(deadline)?;
        let identity = match identity {
            Ok(reply) if reply.status == 200 => reply,
            Ok(_) => {
                failure = "paxeer_node_unavailable";
                continue;
            }
            Err(_) => {
                failure = "paxeer_unreachable";
                continue;
            }
        };
        let valid_network = (identity.content_type == "application/json")
            .then(|| serde_json::from_slice::<Value>(&identity.body).ok())
            .flatten()
            .is_some_and(|body| {
                body["jsonrpc"] == "2.0"
                    && body["id"] == "route-network"
                    && body["result"]
                        .as_str()
                        .and_then(|s| s.strip_prefix("0x"))
                        .and_then(|s| u64::from_str_radix(s, 16).ok())
                        == Some(125)
                    && body.get("error").is_none()
            });
        if !valid_network {
            failure = "paxeer_wrong_network_or_unavailable";
            continue;
        }
        check_deadline(deadline)?;
        let result = config.client.request_unauthenticated(
            &target,
            &OutboundRequest {
                method: "POST",
                path,
                idempotency: None,
                content_type: "application/json",
                body: &body,
            },
        );
        check_deadline(deadline)?;
        match result {
            Ok(upstream) if upstream.status == 200 => {
                answered = Some(upstream);
                break;
            }
            Ok(upstream) => {
                eprintln!(
                    "paxeer_endpoint_failed endpoint={}:{} status={}",
                    endpoint.host, endpoint.port, upstream.status
                );
                failure = "paxeer_node_unavailable";
            }
            Err(error) => {
                eprintln!(
                    "paxeer_endpoint_failed endpoint={}:{} transport={error}",
                    endpoint.host, endpoint.port
                );
                failure = "paxeer_unreachable";
            }
        }
    }
    let upstream = answered.ok_or(failure)?;
    if upstream.content_type != "application/json" {
        return Err("paxeer_node_unavailable");
    }
    let document: Value =
        serde_json::from_slice(&upstream.body).map_err(|_| "invalid_paxeer_response")?;
    validate_reply(request, &document)?;
    Ok(document)
}

// Internal token batches use unique field IDs. Nodes may reorder replies.
fn validate_reply(request: &Value, document: &Value) -> Result<(), &'static str> {
    let matches = |request: &Value, reply: &Value| {
        reply["jsonrpc"] == "2.0"
            && reply.get("id") == request.get("id")
            && reply.get("result").is_some() != reply.get("error").is_some()
    };
    let valid = if let Some(calls) = request.as_array() {
        document.as_array().is_some_and(|answers| {
            answers.len() == calls.len()
                && calls
                    .iter()
                    .all(|call| answers.iter().any(|answer| matches(call, answer)))
        })
    } else {
        matches(request, document)
    };
    valid.then_some(()).ok_or("invalid_paxeer_response")
}

fn receipt_params(params: Option<&Value>) -> bool {
    matches!(params.and_then(Value::as_array).map(Vec::as_slice), Some([hash])
        if hash.as_str().is_some_and(|hash| hash.starts_with("0x")
            && hash.len() == 66 && hash[2..].bytes().all(|b| b.is_ascii_hexdigit())))
}

/// Relays one EVM request under the caller's own identifier.
pub(super) fn relay(config: &Config, id: &Value, method: &str, params: Option<&Value>) -> Value {
    if method == "pax_sequencerReceipt" && !receipt_params(params) {
        return super::rpc::error(id, -32602, "Invalid params");
    }
    if config.paxeer.is_none() {
        return unconfigured(id);
    }
    if !evm::relayable_method(method) {
        if evm::SUBSCRIPTION_METHODS.contains(&method) {
            return super::rpc::error(id, -32004, "Subscriptions are not relayed");
        }
        return super::rpc::error(id, -32601, "Method not relayed");
    }
    let mut request = Map::new();
    request.insert("jsonrpc".into(), json!("2.0"));
    request.insert("id".into(), id.clone());
    request.insert("method".into(), json!(method));
    match params {
        None => {}
        Some(params @ (Value::Array(_) | Value::Object(_))) => {
            request.insert("params".into(), params.clone());
        }
        Some(_) => return super::rpc::error(id, -32602, "Invalid params"),
    }
    match node(config, &Value::Object(request)) {
        Ok(answer) => answer,
        Err(code) => unavailable(id, code),
    }
}

/// One `eth_call` against a native precompile, returning its raw answer bytes.
fn call(node: &mut Node<'_>, to: &[u8; 20], data: &[u8]) -> Result<Vec<u8>, &'static str> {
    let request = json!({
        "jsonrpc": "2.0",
        "id": "px-call",
        "method": "eth_call",
        "params": [{"to": evm::address_hex(to), "data": format!("0x{}", super::hex(data))}, "latest"]
    });
    let answer = node(&request)?;
    let Some(result) = answer.get("result").and_then(Value::as_str) else {
        return Err("paxeer_call_refused");
    };
    super::decode_hex(result.strip_prefix("0x").unwrap_or(result), 128 * 1024)
        .map_err(|_| "invalid_paxeer_response")
}

fn quantity(node: &mut Node<'_>, method: &str, params: &Value) -> Result<String, &'static str> {
    let request = json!({"jsonrpc":"2.0","id":"px-read","method":method,"params":params});
    let answer = node(&request)?;
    answer
        .get("result")
        .and_then(Value::as_str)
        .filter(|value| value.starts_with("0x") && value.len() <= 66)
        .map(str::to_owned)
        .ok_or("invalid_paxeer_response")
}

/// The Paxeer head height as `eth_blockNumber` answers it.
pub(super) fn block_number(node: &mut Node<'_>) -> Result<u64, &'static str> {
    let block = quantity(node, "eth_blockNumber", &json!([]))?;
    u64::from_str_radix(&block[2..], 16).map_err(|_| "invalid_paxeer_response")
}

fn hex32(bytes: &[u8; 32]) -> String {
    crate::encoding::hex_encode(bytes)
}

fn is_zero(bytes: &[u8]) -> bool {
    bytes.iter().all(|byte| *byte == 0)
}

/// One account as both domains know it.
struct Resolution {
    evm: Option<[u8; 20]>,
    pax_address: Option<String>,
    did_public_key: Option<[u8; 32]>,
    layerx_account: Option<[u8; 32]>,
}

impl Resolution {
    fn document(&self) -> Value {
        wallet_contract::account_document(
            self.evm,
            self.pax_address.clone(),
            self.did_public_key,
            self.layerx_account,
        )
    }
    #[cfg(test)]
    fn did(&self) -> Option<String> {
        self.did_public_key
            .map(|key| format!("did:layerx:{}", hex32(&key)))
    }
}

pub(super) fn no_params(params: Option<&Value>) -> bool {
    match params {
        None | Some(Value::Null) => true,
        Some(Value::Array(args)) => args.is_empty(),
        Some(_) => false,
    }
}

fn account_selector(params: Option<&Value>) -> Result<Selector, i32> {
    let Some(Value::Array(args)) = params else {
        return Err(-32602);
    };
    let [Value::String(account)] = args.as_slice() else {
        return Err(-32602);
    };
    if let Some(address) = evm::parse_address(account) {
        if account.starts_with("0x") {
            return Ok(Selector::Evm(address));
        }
    }
    let explicit_did = account.strip_prefix("did:layerx:");
    let key = explicit_did.unwrap_or(account.as_str());
    let key = super::parse_hex32(key).map_err(|_| -32602)?;
    if is_zero(&key) {
        return Err(-32602);
    }
    Ok(if explicit_did.is_some() {
        Selector::Did(key)
    } else {
        Selector::NativeAccount(key)
    })
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Selector {
    Evm([u8; 20]),
    Did([u8; 32]),
    NativeAccount([u8; 32]),
}

/// Why a DID has no EVM address: addr `0x1004` answers it unbound.
pub(super) const UNBOUND_DID: &str = "identity_binding_unavailable";

/// The EVM address addr `0x1004` `getEvmAddrByLayerX` answers for a DID.
pub(super) fn bound_address(answer: &[u8]) -> Result<[u8; 20], &'static str> {
    let bound = evm::decode_address(answer).map_err(|_| "invalid_paxeer_response")?;
    if is_zero(&bound) {
        return Err(UNBOUND_DID);
    }
    Ok(bound)
}

fn resolve(node: &mut Node<'_>, selector: &Selector) -> Result<Resolution, &'static str> {
    let address = match selector {
        Selector::Evm(address) => *address,
        Selector::NativeAccount(_) => {
            return Err("native_account_reverse_resolution_unsupported");
        }
        Selector::Did(key) => bound_address(&call(
            node,
            &evm::ADDR_PRECOMPILE,
            &evm::calldata_word(evm::SELECTOR_GET_EVM_ADDR_BY_LAYERX, key),
        )?)?,
    };
    let answer = call(
        node,
        &evm::ADDR_PRECOMPILE,
        &evm::calldata_address(evm::SELECTOR_GET_UNIFIED_ACCOUNT, &address),
    )?;
    let unified = evm::decode_unified_account(&answer).map_err(|_| "invalid_paxeer_response")?;
    let bound = !is_zero(&unified.did_public_key);
    validate_resolution(selector, &address, &unified)?;
    if bound {
        let reverse = call(
            node,
            &evm::ADDR_PRECOMPILE,
            &evm::calldata_word(
                evm::SELECTOR_GET_EVM_ADDR_BY_LAYERX,
                &unified.did_public_key,
            ),
        )?;
        if evm::decode_address(&reverse).map_err(|_| "invalid_paxeer_response")? != address {
            return Err("conflicting_identity_binding");
        }
    }
    Ok(Resolution {
        evm: Some(address),
        pax_address: Some(unified.pax_address).filter(|value| !value.is_empty()),
        did_public_key: bound.then_some(unified.did_public_key),
        layerx_account: (bound && !is_zero(&unified.layerx_main_account_id))
            .then_some(unified.layerx_main_account_id),
    })
}

fn validate_resolution(
    selector: &Selector,
    address: &[u8; 20],
    unified: &evm::UnifiedAccount,
) -> Result<(), &'static str> {
    if unified.evm != *address
        || is_zero(&unified.did_public_key) != is_zero(&unified.layerx_main_account_id)
    {
        return Err("conflicting_identity_binding");
    }
    if !is_zero(&unified.did_public_key) {
        let name = format!("agent:did:layerx:{}:main", hex32(&unified.did_public_key));
        let account = layerx_types::account::AccountId::parse(&name)
            .map_err(|_| "conflicting_identity_binding")?;
        let expected = layerx_wire::hash::account_id_for_protocol(&account, 3)
            .map_err(|_| "conflicting_identity_binding")?;
        if unified.layerx_main_account_id != expected {
            return Err("conflicting_identity_binding");
        }
    }
    if let Selector::Did(key) = selector {
        if *key != unified.did_public_key {
            return Err("conflicting_identity_binding");
        }
    }
    Ok(())
}

fn resolved(config: &Config, id: &Value, params: Option<&Value>) -> Result<Resolution, Value> {
    if config.paxeer.is_none() {
        return Err(unconfigured(id));
    }
    let selector = account_selector(params).map_err(|code| {
        super::rpc::error(
            id,
            code,
            if code == -32602 {
                "Invalid params"
            } else {
                "Read unavailable"
            },
        )
    })?;
    resolve(&mut |request| node(config, request), &selector).map_err(|code| unavailable(id, code))
}

/// The selector of a history read: an `0x` EVM address or an explicit
/// `did:layerx:` DID. A bare native account key names no EVM address and is
/// invalid params, like every other form.
pub(super) fn history_selector(account: &str) -> Result<Selector, i32> {
    match account_selector(Some(&json!([account])))? {
        Selector::NativeAccount(_) => Err(-32602),
        selector => Ok(selector),
    }
}

/// The refusal of a history read whose resolution failed: a DID with no
/// binding is invalid params, no configured Paxeer endpoint is its own
/// refusal, anything else is the Paxeer read failure.
pub(super) fn history_refusal(id: &Value, code: &'static str) -> Value {
    if code == "paxeer_rpc_not_configured" {
        unconfigured(id)
    } else if code == UNBOUND_DID {
        let mut refusal = super::rpc::error(id, -32602, "Invalid params");
        refusal["error"]["data"] = json!({"code": code});
        refusal
    } else {
        unavailable(id, code)
    }
}

/// The EVM address one history read pages on the indexer, with the
/// resolution document naming both halves. A DID resolves through addr
/// `0x1004` alone; the kernel is never asked.
pub(super) fn history_account(
    node: &mut Node<'_>,
    id: &Value,
    account: &str,
) -> Result<(Value, String), Value> {
    let selector =
        history_selector(account).map_err(|code| super::rpc::error(id, code, "Invalid params"))?;
    let resolution = resolve(node, &selector).map_err(|code| history_refusal(id, code))?;
    let address = resolution
        .evm
        .ok_or_else(|| unavailable(id, "invalid_paxeer_response"))?;
    Ok((resolution.document(), evm::address_hex(&address)))
}

#[cfg(test)]
fn validate_native_listing(resolution: &Resolution, listing: &Value) -> Result<(), &'static str> {
    use sha2::{Digest as _, Sha256};
    let did = resolution.did().ok_or("conflicting_identity_binding")?;
    if listing.get("did").and_then(Value::as_str) != Some(did.as_str()) {
        return Err("conflicting_identity_binding");
    }
    let accounts = listing
        .get("accounts")
        .and_then(Value::as_array)
        .ok_or("conflicting_identity_binding")?;
    let prefix = format!("agent:{did}:");
    let mut seen = std::collections::BTreeSet::new();
    for record in accounts {
        let name = record
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| name.starts_with(&prefix))
            .ok_or("conflicting_identity_binding")?;
        let suffix = name
            .strip_prefix(&prefix)
            .ok_or("conflicting_identity_binding")?;
        let owned = suffix == "main"
            || suffix.split_once(':').is_some_and(|(kind, tail)| {
                matches!(kind, "asset" | "budget" | "escrow" | "stream" | "margin")
                    && !tail.is_empty()
                    && !tail.contains(':')
            });
        if !owned
            || name.len() > layerx_types::limits::MAX_ACCOUNT_NAME_BYTES
            || !name.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-:".contains(&byte)
            })
        {
            return Err("conflicting_identity_binding");
        }
        let length = u32::try_from(name.len()).map_err(|_| "conflicting_identity_binding")?;
        let mut hash = Sha256::new();
        hash.update(b"LX:ACCOUNT:v1");
        hash.update(length.to_be_bytes());
        hash.update(name.as_bytes());
        let expected: [u8; 32] = hash.finalize().into();
        let actual = record
            .get("account_id")
            .and_then(Value::as_str)
            .and_then(|id| super::parse_hex32(id).ok())
            .ok_or("conflicting_identity_binding")?;
        if actual != expected || !seen.insert(actual) {
            return Err("conflicting_identity_binding");
        }
    }
    Ok(())
}

fn resolve_account(config: &Config, id: &Value, params: Option<&Value>) -> Value {
    match resolved(config, id, params) {
        Ok(resolution) => json!({"jsonrpc":"2.0","id":id,"result":resolution.document()}),
        Err(refusal) => refusal,
    }
}

fn node_at_height(
    node: &mut Node<'_>,
    height: u64,
    request: &Value,
) -> Result<Value, &'static str> {
    let mut request = request.clone();
    if request["method"] == "eth_call" {
        request["params"][1] = json!(format!("0x{height:x}"));
    }
    node(&request)
}

fn resolved_at_height(
    config: &Config,
    id: &Value,
    params: Option<&Value>,
) -> Result<(Resolution, u64), Value> {
    if config.paxeer.is_none() {
        return Err(unconfigured(id));
    }
    let selector =
        account_selector(params).map_err(|code| super::rpc::error(id, code, "Invalid params"))?;
    let height =
        block_number(&mut |request| node(config, request)).map_err(|code| unavailable(id, code))?;
    let resolution = match resolve(
        &mut |request| node_at_height(&mut |request| node(config, request), height, request),
        &selector,
    ) {
        Ok(resolution) => resolution,
        Err(UNBOUND_DID) => {
            let Selector::Did(key) = selector else {
                return Err(unavailable(id, UNBOUND_DID));
            };
            let name = format!("agent:did:layerx:{}:main", hex32(&key));
            let account = layerx_types::account::AccountId::parse(&name)
                .map_err(|_| unavailable(id, "conflicting_identity_binding"))?;
            let account = layerx_wire::hash::account_id_for_protocol(&account, 3)
                .map_err(|_| unavailable(id, "conflicting_identity_binding"))?;
            Resolution {
                evm: None,
                pax_address: None,
                did_public_key: Some(key),
                layerx_account: Some(account),
            }
        }
        Err(code) => return Err(unavailable(id, code)),
    };
    Ok((resolution, height))
}

fn get_account(config: &Config, id: &Value, params: Option<&Value>) -> Value {
    if let Some([Value::String(did), Value::String(asset)]) =
        params.and_then(Value::as_array).map(Vec::as_slice)
    {
        if wallet_contract::key(asset).is_err()
            || did
                .strip_prefix("did:layerx:")
                .is_none_or(|key| wallet_contract::key(key).is_err())
        {
            return super::rpc::error(id, -32602, "Invalid params");
        }
        let height = match block_number(&mut |request| node(config, request)) {
            Ok(height) => height,
            Err(code) => return unavailable(id, code),
        };
        return match wallet_contract::ledger_account(did, asset, height, &mut |data| {
            call(
                &mut |request| {
                    node_at_height(&mut |request| node(config, request), height, request)
                },
                &evm::LEDGER_PRECOMPILE,
                data,
            )
        }) {
            Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
            Err(code) => unavailable(id, code),
        };
    }
    let (resolution, height) = match resolved_at_height(config, id, params) {
        Ok(snapshot) => snapshot,
        Err(refusal) => return refusal,
    };
    let paxeer = match resolution.evm {
        None => Value::Null,
        Some(address) => {
            let address = evm::address_hex(&address);
            let block = format!("0x{height:x}");
            let balance = match quantity(
                &mut |request| node(config, request),
                "eth_getBalance",
                &json!([address, block]),
            ) {
                Ok(balance) => balance,
                Err(code) => return unavailable(id, code),
            };
            let nonce = match quantity(
                &mut |request| node(config, request),
                "eth_getTransactionCount",
                &json!([address, block]),
            ) {
                Ok(nonce) => nonce,
                Err(code) => return unavailable(id, code),
            };
            json!({"address": address, "balance": balance, "nonce": nonce, "height": height})
        }
    };
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {"account": resolution.document(), "paxeer": paxeer}
    })
}

const ASSET_LIST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(10);

fn layerx_assets(
    config: &Config,
    id: &Value,
    cursor: Option<u64>,
    limit: usize,
) -> Result<(Vec<Value>, Option<u64>), Value> {
    let indexer = config
        .indexer
        .as_ref()
        .ok_or_else(|| unavailable(id, "indexer_not_configured"))?;
    if !public_reads::consume_read(&config.read_windows) {
        return Err(unavailable(id, "public_read_rate_limit"));
    }
    // The indexer's keyset contract is registration order, not lexical asset order.
    // Request exactly one bounded page; never walk its continuation here.
    let query = cursor.map_or_else(
        || format!("limit={limit}"),
        |cursor| format!("limit={limit}&cursor={cursor}"),
    );
    let answer = match indexer {
        super::history::Indexer::Tls(endpoint) => {
            config.client.get_with_query(endpoint, "/v1/assets", &query)
        }
        super::history::Indexer::Loopback {
            address,
            authority,
            base_path,
        } => layerx_platform_gateway::http::loopback_get(
            *address,
            authority,
            &format!("{base_path}/v1/assets"),
            &query,
        ),
    }
    .map_err(|_| unavailable(id, "indexer_unreachable"))?;
    if answer.status != 200 || answer.content_type != "application/json" {
        return Err(unavailable(id, "indexer_assets_unavailable"));
    }
    let document: Value = serde_json::from_slice(&answer.body)
        .map_err(|_| unavailable(id, "invalid_indexer_response"))?;
    let rows = document
        .get("items")
        .and_then(Value::as_array)
        .filter(|rows| rows.len() <= limit)
        .ok_or_else(|| unavailable(id, "invalid_indexer_response"))?;
    if document["version"] != 1 {
        return Err(unavailable(id, "invalid_indexer_response"));
    }
    let next = match document.get("next_cursor") {
        Some(Value::Null) => None,
        Some(Value::String(next)) if rows.len() == limit => {
            let parsed = next
                .parse::<u64>()
                .ok()
                .filter(|next| *next > cursor.unwrap_or(0) && i64::try_from(*next).is_ok())
                .filter(|parsed| parsed.to_string() == *next)
                .ok_or_else(|| unavailable(id, "invalid_indexer_response"))?;
            Some(parsed)
        }
        _ => return Err(unavailable(id, "invalid_indexer_response")),
    };
    let mut records = Vec::with_capacity(rows.len());
    let mut seen = std::collections::BTreeSet::new();
    for row in rows {
        let asset_id = row
            .get("asset")
            .and_then(Value::as_str)
            .filter(|asset| !asset.is_empty() && seen.insert(*asset))
            .ok_or_else(|| unavailable(id, "invalid_indexer_response"))?;
        let kind = row
            .get("kind")
            .and_then(Value::as_str)
            .ok_or_else(|| unavailable(id, "invalid_indexer_response"))?;
        let denom = row
            .get("denom")
            .filter(|denom| denom.is_null() || denom.is_string())
            .ok_or_else(|| unavailable(id, "invalid_indexer_response"))?;
        records.push(json!({"asset_id": asset_id, "denom": denom, "kind": kind}));
    }
    Ok((records, next))
}

/// Successful ledger reads include the optional `OpenRPC` `paused` and `verification` fields.
/// Bank metadata and failed reads retain their existing shapes in `custody_asset`.
fn layerx_asset_metadata(asset: &evm::LedgerAsset) -> Value {
    json!({"name": asset.name, "symbol": asset.symbol,
        "decimals": asset.decimals, "supply": asset.total_units.to_string(),
        "paused": asset.paused, "verification": "authenticated_committed_snapshot"})
}

type Address = [u8; 20];

#[derive(Clone, Default, PartialEq)]
struct TokenMetadata {
    name: Option<String>,
    symbol: Option<String>,
    decimals: Option<u8>,
}

#[derive(Default)]
struct TokenCache {
    values: std::collections::HashMap<Address, TokenMetadata>,
    order: std::collections::VecDeque<(std::time::Instant, Address)>,
}

impl TokenCache {
    fn expire(&mut self, now: std::time::Instant) {
        while self
            .order
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at).as_secs() >= 3600)
        {
            self.evict();
        }
    }

    fn evict(&mut self) {
        if let Some((_, address)) = self.order.pop_front() {
            self.values.remove(&address);
        }
    }

    fn insert(&mut self, now: std::time::Instant, address: Address, metadata: TokenMetadata) {
        if let Some(existing) = self.values.get_mut(&address) {
            // Filling a missing field must not extend the other fields' lifetime.
            existing.name = existing.name.take().or(metadata.name);
            existing.symbol = existing.symbol.take().or(metadata.symbol);
            existing.decimals = existing.decimals.or(metadata.decimals);
        } else if metadata != TokenMetadata::default() {
            if self.values.len() >= 4096 {
                self.evict();
            }
            self.order.push_back((now, address));
            self.values.insert(address, metadata);
        }
    }
}

// The gateway serves only chain 125. Never hold the lock across an RPC.
static TOKEN_CACHE: std::sync::LazyLock<std::sync::Mutex<TokenCache>> =
    std::sync::LazyLock::new(Default::default);

fn token_text(bytes: &[u8], limit: usize) -> Option<String> {
    let text = if bytes.len() == 32 {
        let end = bytes.iter().rposition(|b| *b != 0)? + 1;
        std::str::from_utf8(&bytes[..end]).ok()?.to_owned()
    } else {
        let answer = evm::Answer::new(bytes);
        if answer.u64(0).ok()? != 32 || usize::try_from(answer.u64(1).ok()?).ok()? > limit {
            return None;
        }
        answer.string(0, 0).ok()?
    };
    if text.trim().is_empty()
        || text.chars().any(|c| {
            c.is_control()
                || matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' |
        '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}' |
        '\u{e0000}'..='\u{e007f}')
        })
    {
        return None;
    }
    Some(text)
}

fn token_bytes(reply: &Value) -> Option<Vec<u8>> {
    let hex = reply.get("result")?.as_str()?.strip_prefix("0x")?;
    if hex.len() > 2 * 8192 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    super::decode_hex(hex, 8192).ok()
}

fn token_asset(
    node: &mut Node<'_>,
    address: Address,
    height: u64,
    pending: &mut Vec<(Address, TokenMetadata)>,
) -> Result<Value, &'static str> {
    let cached = {
        let mut cache = TOKEN_CACHE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        cache.expire(std::time::Instant::now());
        cache.values.get(&address).cloned().unwrap_or_default()
    };
    let mut metadata = TokenMetadata::default();
    let mut calls = Vec::new();
    for (field, selector, needed) in [
        ("name", "0x06fdde03", cached.name.is_none()),
        ("symbol", "0x95d89b41", cached.symbol.is_none()),
        ("decimals", "0x313ce567", cached.decimals.is_none()),
        ("supply", "0x18160ddd", true),
    ] {
        if needed {
            calls.push(json!({"jsonrpc":"2.0","id":field,"method":"eth_call",
                "params":[{"to":evm::address_hex(&address),"data":selector},format!("0x{height:x}")]}));
        }
    }
    let replies = node(&Value::Array(calls))?;
    let mut supply = None;
    for reply in replies.as_array().ok_or("invalid_paxeer_response")? {
        let Some(bytes) = token_bytes(reply) else {
            continue;
        };
        match reply["id"].as_str() {
            Some("name") => metadata.name = token_text(&bytes, 128),
            Some("symbol") => metadata.symbol = token_text(&bytes, 32),
            Some("decimals") if bytes.len() == 32 => {
                metadata.decimals = evm::decode_u8(&bytes).ok()
            }
            Some("supply") if bytes.len() == 32 => {
                supply = evm::decode_word(&bytes)
                    .ok()
                    .map(|word| evm::uint256_decimal(&word))
            }
            _ => {}
        }
    }
    let result = json!({"name":cached.name.as_ref().or(metadata.name.as_ref()),"symbol":cached.symbol.as_ref().or(metadata.symbol.as_ref()),"decimals":cached.decimals.as_ref().or(metadata.decimals.as_ref()),"supply":supply});
    if metadata != TokenMetadata::default() {
        pending.push((address, metadata));
    }
    Ok(result)
}

fn custody_asset(
    node: &mut Node<'_>,
    record: &Value,
    height: u64,
    pending: &mut Vec<(Address, TokenMetadata)>,
) -> Result<Value, &'static str> {
    if record["denom"].as_str().is_none_or(str::is_empty) {
        if record["asset_id"] == "evm:native" && record["kind"] == "native" {
            return Ok(json!({"name":"PAX","symbol":"PAX","decimals":18,"supply":null}));
        }
        if matches!(record["kind"].as_str(), Some("erc20" | "pointer")) {
            if let Some(address) = record["asset_id"]
                .as_str()
                .and_then(|s| s.strip_prefix("evm:"))
                .filter(|s| s.starts_with("0x"))
                .and_then(evm::parse_address)
            {
                return token_asset(node, address, height, pending);
            }
        }
    }
    let mut node = |request: &Value| node_at_height(node, height, request);
    let metadata = (|| -> Result<Value, &'static str> {
        if matches!(record["kind"].as_str(), Some("layerx" | "ledger")) {
            let id = record["asset_id"]
                .as_str()
                .and_then(|id| super::parse_hex32(id).ok())
                .filter(|id| !is_zero(id))
                .ok_or("invalid_asset_id")?;
            let answer = call(
                &mut node,
                &evm::LEDGER_PRECOMPILE,
                &evm::calldata_word(evm::SELECTOR_GET_ASSET, &id),
            )?;
            let asset = evm::decode_ledger_asset(&answer).map_err(|_| "invalid_ledger_asset")?;
            if asset.asset_id != id {
                return Err("invalid_ledger_asset");
            }
            return Ok(layerx_asset_metadata(&asset));
        }
        let denom = record["denom"]
            .as_str()
            .filter(|denom| !denom.is_empty())
            .ok_or("missing_bank_denom")?;
        let mut bank = |selector| {
            call(
                &mut node,
                &evm::BANK_PRECOMPILE,
                &evm::calldata_string(selector, denom),
            )
        };
        let name = bank(evm::SELECTOR_BANK_NAME)?;
        let name = evm::Answer::new(&name)
            .string(0, 0)
            .map_err(|_| "invalid_bank_metadata")?;
        let symbol = bank(evm::SELECTOR_BANK_SYMBOL)?;
        let symbol = evm::Answer::new(&symbol)
            .string(0, 0)
            .map_err(|_| "invalid_bank_metadata")?;
        let decimals = bank(evm::SELECTOR_BANK_DECIMALS)?;
        let decimals = evm::decode_u8(&decimals).map_err(|_| "invalid_bank_metadata")?;
        let supply = bank(evm::SELECTOR_BANK_SUPPLY)?;
        let supply = evm::decode_word(&supply).map_err(|_| "invalid_bank_metadata")?;
        Ok(json!({"name": name, "symbol": symbol, "decimals": decimals,
            "supply": evm::uint256_decimal(&supply)}))
    })();
    match metadata {
        Ok(metadata) => Ok(metadata),
        Err(
            code @ ("public_read_rate_limit"
            | "asset_list_deadline_exceeded"
            | "paxeer_unreachable"
            | "paxeer_node_unavailable"
            | "paxeer_wrong_network_or_unavailable"),
        ) => Err(code),
        Err(_) => Ok(json!({"name": null, "symbol": null, "decimals": null, "supply": null})),
    }
}

fn list_assets(config: &Config, id: &Value, params: Option<&Value>) -> Value {
    if config.paxeer.is_none() {
        return unconfigured(id);
    }
    let (cursor, limit) = match wallet_contract::page_params(params) {
        Ok(page) if page.1 <= MAX_JOINED_ASSETS => page,
        _ => return super::rpc::error(id, -32602, "Invalid params"),
    };
    let started = std::time::Instant::now();
    let (records, next_cursor) = match layerx_assets(config, id, cursor, limit) {
        Ok(records) => records,
        Err(refusal) => return refusal,
    };
    if !public_reads::consume_read(&config.read_windows) {
        return unavailable(id, "public_read_rate_limit");
    }
    let mut node = |request: &Value| {
        if started.elapsed() >= ASSET_LIST_DEADLINE {
            return Err("asset_list_deadline_exceeded");
        }
        let answer = node_before(config, request, Some(started + ASSET_LIST_DEADLINE));
        if started.elapsed() >= ASSET_LIST_DEADLINE {
            return Err("asset_list_deadline_exceeded");
        }
        answer
    };
    let height = match block_number(&mut node) {
        Ok(height) => height,
        Err(code) => return unavailable(id, code),
    };
    // Page before joining: a small requested page bounds native metadata reads.
    let mut pending = Vec::new();
    let mut records = records;
    for record in &mut records {
        let metadata = match custody_asset(&mut node, record, height, &mut pending) {
            Ok(value) => value,
            Err(code) => return unavailable(id, code),
        };
        record
            .as_object_mut()
            .unwrap_or_else(|| panic!("asset record is an object"))
            .extend(
                metadata
                    .as_object()
                    .unwrap_or_else(|| panic!("asset metadata is an object"))
                    .clone(),
            );
    }
    // Publish only after the entire page succeeded.
    if !pending.is_empty() {
        let mut cache = TOKEN_CACHE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let now = std::time::Instant::now();
        cache.expire(now);
        for (address, metadata) in pending {
            cache.insert(now, address, metadata);
        }
    }
    json!({"jsonrpc":"2.0","id":id,"result": {
        "height": height, "assets": records, "joined_limit": MAX_JOINED_ASSETS,
        "next_cursor": next_cursor.map(|cursor| cursor.to_string()), "order": "registration"
    }})
}

fn decode_coins(answer: &[u8]) -> Result<Vec<Value>, &'static str> {
    evm::decode_coins(answer)
        .map(|coins| coins.into_iter().map(|(denom, amount)| json!({"denom": denom, "amount": evm::uint256_decimal(&amount)})).collect())
        .map_err(|_| "invalid_paxeer_response")
}

fn get_balances(config: &Config, id: &Value, params: Option<&Value>) -> Value {
    let (resolution, height) = match resolved_at_height(config, id, params) {
        Ok(snapshot) => snapshot,
        Err(refusal) => return refusal,
    };
    let Some(address) = resolution.evm else {
        return unavailable(id, UNBOUND_DID);
    };
    let answer = match call(
        &mut |request| node_at_height(&mut |request| node(config, request), height, request),
        &evm::BANK_PRECOMPILE,
        &evm::calldata_address(evm::SELECTOR_BANK_ALL_BALANCES, &address),
    ) {
        Ok(answer) => answer,
        Err(code) => return unavailable(id, code),
    };
    let balances = match decode_coins(&answer) {
        Ok(balances) => balances,
        Err(code) => return unavailable(id, code),
    };
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {"account": resolution.document(), "height": height, "balances": balances}
    })
}

fn get_network(config: &Config, id: &Value, params: Option<&Value>) -> Value {
    if config.paxeer.is_none() {
        return unconfigured(id);
    }
    if !no_params(params) {
        return super::rpc::error(id, -32602, "Invalid params");
    }
    let chain_id = match quantity(
        &mut |request| node(config, request),
        "eth_chainId",
        &json!([]),
    ) {
        Ok(chain_id) => chain_id,
        Err(code) => return unavailable(id, code),
    };
    let block = match quantity(
        &mut |request| node(config, request),
        "eth_blockNumber",
        &json!([]),
    ) {
        Ok(block) => block,
        Err(code) => return unavailable(id, code),
    };
    let consensus = super::chain_reads::consensus_head(config, id);
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": network_result(&config.network_id, &chain_id, &block, consensus)
    })
}

pub(super) fn network_result(
    network_id: &str,
    chain_id: &str,
    latest_block: &str,
    consensus: Option<super::chain_reads::ConsensusHead>,
) -> Value {
    let consensus_available = consensus.is_some();
    let consensus_value = serde_json::to_value(consensus)
        .unwrap_or_else(|error| panic!("consensus serialization: {error}"));
    let mut result = json!({
        "network_id": network_id,
        "paxeer": {"chain_id": chain_id, "latest_block": latest_block},
        "consensus": consensus_value
    });
    if !consensus_available {
        result["reason"] = json!("consensus_unavailable");
    }
    result
}

/// Answers every unified and relayed EVM method, or `None` when the method
/// belongs to another namespace.
pub(super) fn dispatch(
    config: &Config,
    method: &str,
    id: &Value,
    params: Option<&Value>,
) -> Option<Value> {
    Some(match method {
        "px_resolveAccount" => resolve_account(config, id, params),
        "px_getAccount" => get_account(config, id, params),
        "px_getBalances" => get_balances(config, id, params),
        "px_listAssets" => list_assets(config, id, params),
        "px_getNetwork" => get_network(config, id, params),
        "px_getCapabilities" => super::capabilities::get(config, id, params),
        _ if evm::SEQUENCER_METHODS.contains(&method) => relay(config, id, method, params),
        _ if evm::is_evm_namespace(method) => {
            match super::capabilities::gate(config, id, method, params) {
                Some(refusal) => refusal,
                None => relay(config, id, method, params),
            }
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token_string(text: &[u8]) -> Vec<u8> {
        let mut answer = vec![0; 64];
        answer[31] = 32;
        answer[63] = u8::try_from(text.len()).unwrap_or_default();
        answer.extend(text);
        answer.resize(answer.len().next_multiple_of(32), 0);
        answer
    }

    #[test]
    fn token_text_rejects_bad_layout_and_hostile_labels() {
        let mut bad = token_string(b"bad");
        bad[31] = 33;
        assert_eq!(token_text(&bad, 128), None);
        bad[31] = 32;
        bad[32..64].fill(255);
        assert_eq!(token_text(&bad, 128), None);
        for text in [
            " ",
            "a\nb",
            "\u{202e}x",
            "a\u{2066}",
            "\u{200b}",
            "a\u{feff}",
            "a\0b",
        ] {
            assert_eq!(token_text(&token_string(text.as_bytes()), 128), None);
        }
        assert_eq!(token_text(&token_string(&[255]), 128), None);
        for limit in [32, 128] {
            assert_eq!(
                token_text(&token_string(&vec![b'x'; limit]), limit),
                Some("x".repeat(limit))
            );
            assert_eq!(
                token_text(&token_string(&vec![b'x'; limit + 1]), limit),
                None
            );
        }
        assert_eq!(
            token_bytes(&json!({"result":format!("0x{}", "00".repeat(8193))})),
            None
        );
    }

    #[test]
    fn token_revert_empty_and_invalid_words_are_independent() {
        for name in [
            json!({"error":{"code":3,"message":"execution reverted"}}),
            json!({"result":"0x"}),
        ] {
            let mut node = |_: &Value| {
                Ok(json!([
                    {"id":"name","error":name.get("error"),"result":name.get("result")},
                    {"id":"symbol","result":"0x"},
                    {"id":"decimals","result":format!("0x{:064x}", 255)},
                    {"id":"supply","result":format!("0x{:066x}", 42)}
                ]))
            };
            let mut pending = Vec::new();
            let asset = token_asset(&mut node, [1; 20], 7, &mut pending);
            assert_eq!(
                asset,
                Ok(json!({"name":null,"symbol":null,"decimals":255,"supply":null}))
            );
        }
        for word in [format!("{:064x}", 256), format!("{:066x}", 1), "01".into()] {
            let mut node = |_: &Value| Ok(json!([{"id":"decimals","result":format!("0x{word}")}]));
            let asset = token_asset(&mut node, [2; 20], 7, &mut Vec::new())
                .unwrap_or_else(|e| panic!("{e}"));
            assert!(asset["decimals"].is_null());
        }
    }

    #[test]
    fn token_node_failures_abort_without_publishing() {
        for code in [
            "paxeer_unreachable",
            "public_read_rate_limit",
            "asset_list_deadline_exceeded",
        ] {
            let mut pending = Vec::new();
            let row = |byte| json!({"asset_id":format!("evm:{}",evm::address_hex(&[byte;20])),"kind":"erc20","denom":null});
            let mut good = |calls: &Value| {
                assert_eq!(calls[0]["id"], "name");
                Ok(
                    json!([{"id":"name","result":format!("0x{}",super::super::hex(&token_string(b"first")))}]),
                )
            };
            assert!(custody_asset(&mut good, &row(3), 7, &mut pending).is_ok());
            assert_eq!(
                custody_asset(&mut |_| Err(code), &row(4), 7, &mut pending),
                Err(code)
            );
            assert!(custody_asset(&mut good, &row(3), 7, &mut Vec::new()).is_ok());
        }
    }

    #[test]
    fn token_cache_is_fifo_and_expires_without_negative_entries() {
        let now = std::time::Instant::now();
        let mut cache = TokenCache::default();
        cache.insert(now, [0; 20], TokenMetadata::default());
        assert!(cache.values.is_empty());
        for i in 0_u32..=4096 {
            let mut address = [0; 20];
            address[..4].copy_from_slice(&i.to_be_bytes());
            cache.insert(
                now,
                address,
                TokenMetadata {
                    decimals: Some(0),
                    ..Default::default()
                },
            );
        }
        cache.expire(now + std::time::Duration::from_secs(3599));
        assert_eq!(cache.values.len(), 4096);
        assert!(!cache.values.contains_key(&[0; 20]));
        cache.expire(now + std::time::Duration::from_secs(3600));
        assert!(cache.values.is_empty());
        assert!(cache.order.is_empty());
    }

    #[test]
    fn token_pointer_with_denom_uses_bank() {
        let row = json!({"kind":"pointer","asset_id":format!("evm:{}",evm::address_hex(&[5;20])),"denom":"ubank"});
        let mut node = |request: &Value| {
            assert_eq!(
                request["params"][0]["to"],
                evm::address_hex(&evm::BANK_PRECOMPILE)
            );
            assert_eq!(request["params"][1], "0x7");
            Ok(json!({"result":format!("0x{}",super::super::hex(&token_string(b"bank")))}))
        };
        let asset =
            custody_asset(&mut node, &row, 7, &mut Vec::new()).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(asset["name"], "bank");
    }

    #[test]
    fn listed_layerx_asset_carries_verification_and_decoded_paused() {
        for paused in [false, true] {
            let asset = evm::LedgerAsset {
                asset_id: [0x11; 32],
                symbol: "LED".to_owned(),
                name: "Ledger Asset".to_owned(),
                decimals: 18,
                supply_cap: 100,
                issuer_did: [0x22; 32],
                salt: [0x33; 32],
                issuer_kind: 1,
                custody_kind: 0,
                custody_reference: Vec::new(),
                paused,
                total_units: 42,
            };
            let metadata = layerx_asset_metadata(&asset);
            assert_eq!(metadata["paused"], json!(asset.paused));
            assert_eq!(
                metadata["verification"],
                json!("authenticated_committed_snapshot")
            );
            assert_eq!(metadata["name"], json!(asset.name));
            assert_eq!(metadata["symbol"], json!(asset.symbol));
            assert_eq!(metadata["decimals"], json!(asset.decimals));
            assert_eq!(metadata["supply"], json!("42"));
        }
    }

    #[test]
    fn endpoint_arrays_hold_two_to_eight_distinct_https_names() {
        let url = |index: usize| format!("\"https://api{index}.example.net\"");
        let array =
            |count: usize| format!("[{}]", (1..=count).map(url).collect::<Vec<_>>().join(","));
        for count in [2, 8] {
            assert_eq!(
                parse_endpoints(&array(count)).map(|all| all.len()),
                Ok(count)
            );
        }
        for invalid in [
            array(0),
            array(1),
            array(9),
            "\"https://api1.example.net\"".to_owned(),
            "[\"http://api1.example.net\",\"https://api2.example.net\"]".to_owned(),
            "[\"https://api1.example.net\",\"https://api1.example.net\"]".to_owned(),
        ] {
            assert!(parse_endpoints(&invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn empty_parameter_lists_are_the_only_accepted_shape() {
        assert!(no_params(None));
        assert!(no_params(Some(&Value::Null)));
        assert!(no_params(Some(&json!([]))));
        for invalid in [json!([1]), json!({}), json!("x"), json!(3)] {
            assert!(!no_params(Some(&invalid)), "{invalid}");
        }
    }

    #[test]
    fn account_selectors_accept_both_domains() {
        let address = "0x102132435465768798a9bacbdcedfe0f1e2d3c4b";
        assert!(matches!(
            account_selector(Some(&json!([address]))),
            Ok(Selector::Evm(_))
        ));
        assert!(matches!(
            account_selector(Some(&json!([format!("did:layerx:{}", "61".repeat(32))]))),
            Ok(Selector::Did(_))
        ));
        assert!(matches!(
            account_selector(Some(&json!(["61".repeat(32)]))),
            Ok(Selector::NativeAccount(_))
        ));
        for invalid in [
            json!([]),
            json!([address, address]),
            json!(["0x1234"]),
            json!(["did:layerx:zz"]),
            json!(["did:layerx:".to_owned() + &"00".repeat(32)]),
            json!([1]),
            json!({}),
        ] {
            assert_eq!(account_selector(Some(&invalid)).err(), Some(-32602));
        }
        assert_eq!(account_selector(None).err(), Some(-32602));
    }

    #[test]
    fn resolution_documents_name_both_halves() {
        let bound = Resolution {
            evm: Some([0x11; 20]),
            pax_address: Some("pax1example".to_owned()),
            did_public_key: Some([0x61; 32]),
            layerx_account: Some([0x7c; 32]),
        };
        let document = bound.document();
        assert_eq!(document["bound"], json!(true));
        assert_eq!(
            document["evm_address"],
            json!(format!("0x{}", "11".repeat(20)))
        );
        assert_eq!(
            document["layerx_did"],
            json!(format!("did:layerx:{}", "61".repeat(32)))
        );
        assert_eq!(document["layerx_account"], json!("7c".repeat(32)));
        assert_eq!(bound.did(), Some(format!("did:layerx:{}", "61".repeat(32))));
        let unbound = Resolution {
            evm: Some([0x11; 20]),
            pax_address: Some("pax1example".to_owned()),
            did_public_key: None,
            layerx_account: None,
        };
        let document = unbound.document();
        assert_eq!(document["bound"], json!(false));
        assert_eq!(document["layerx_did"], Value::Null);
        assert_eq!(document["layerx_account"], Value::Null);
        assert_eq!(unbound.did(), None);
    }
}

#[cfg(test)]
mod identity_selector_contract {
    use super::*;
    #[test]
    fn identical_hex_has_distinct_did_and_native_meanings() {
        let key = "61".repeat(32);
        assert!(matches!(
            account_selector(Some(&json!([key]))),
            Ok(Selector::NativeAccount(_))
        ));
        assert!(matches!(
            account_selector(Some(&json!([format!("did:layerx:{key}")]))),
            Ok(Selector::Did(_))
        ));
    }
}

#[cfg(test)]
mod identity_ownership_contract {
    use super::*;

    fn canonical(did: [u8; 32], suffix: &str) -> (String, [u8; 32]) {
        let name = format!("agent:did:layerx:{}:{suffix}", hex32(&did));
        let account = layerx_types::account::AccountId::parse(&name)
            .unwrap_or_else(|error| panic!("canonical name: {error:?}"));
        let id = layerx_wire::hash::account_id_for_protocol(&account, 3)
            .unwrap_or_else(|error| panic!("native account: {error:?}"));
        (name, id)
    }

    #[test]
    fn canonical_main_account_is_bound_to_the_exact_did() {
        let did = ed25519_dalek::SigningKey::from_bytes(&[71; 32])
            .verifying_key()
            .to_bytes();
        let address = [9; 20];
        let (_, account) = canonical(did, "main");
        let mut unified = evm::UnifiedAccount {
            evm: address,
            pax_address: String::new(),
            did_public_key: did,
            layerx_main_account_id: account,
        };
        assert_eq!(
            validate_resolution(&Selector::Did(did), &address, &unified),
            Ok(())
        );
        assert_eq!(
            validate_resolution(&Selector::Evm(address), &address, &unified),
            Ok(())
        );
        unified.layerx_main_account_id[0] ^= 1;
        assert_eq!(
            validate_resolution(&Selector::Did(did), &address, &unified),
            Err("conflicting_identity_binding")
        );
        unified.layerx_main_account_id = account;
        assert_eq!(
            validate_resolution(&Selector::Did([3; 32]), &address, &unified),
            Err("conflicting_identity_binding")
        );
        assert_eq!(
            validate_resolution(&Selector::Evm([8; 20]), &[8; 20], &unified),
            Err("conflicting_identity_binding")
        );
    }

    #[test]
    fn native_listing_refuses_another_owner_or_noncanonical_account() {
        let did = ed25519_dalek::SigningKey::from_bytes(&[72; 32])
            .verifying_key()
            .to_bytes();
        let (name, account) = canonical(did, "main");
        let resolution = Resolution {
            evm: Some([9; 20]),
            pax_address: None,
            did_public_key: Some(did),
            layerx_account: Some(account),
        };
        let listing = json!({"did": resolution.did(), "accounts": [{
            "name": name, "account_id": hex32(&account),
        }]});
        assert_eq!(validate_native_listing(&resolution, &listing), Ok(()));
        let mut other = listing.clone();
        other["did"] = json!(format!("did:layerx:{}", "11".repeat(32)));
        assert_eq!(
            validate_native_listing(&resolution, &other),
            Err("conflicting_identity_binding")
        );
        other = listing.clone();
        other["accounts"][0]["account_id"] = json!(hex32(&did));
        assert_eq!(
            validate_native_listing(&resolution, &other),
            Err("conflicting_identity_binding")
        );
        other = listing.clone();
        let (foreign_name, foreign_account) = canonical([3; 32], "main");
        other["accounts"][0] = json!({"name":foreign_name,"account_id":hex32(&foreign_account)});
        assert_eq!(
            validate_native_listing(&resolution, &other),
            Err("conflicting_identity_binding")
        );
        other = listing.clone();
        let prefixed_owner = format!("agent:did:layerx:{}:other:main", hex32(&did));
        let foreign = layerx_types::account::AccountId::parse(&prefixed_owner)
            .unwrap_or_else(|error| panic!("extended owner: {error:?}"));
        let foreign_id = layerx_wire::hash::account_id_for_protocol(&foreign, 3)
            .unwrap_or_else(|error| panic!("extended owner account: {error:?}"));
        other["accounts"][0] = json!({"name":prefixed_owner,"account_id":hex32(&foreign_id)});
        assert_eq!(
            validate_native_listing(&resolution, &other),
            Err("conflicting_identity_binding")
        );
        assert_eq!(validate_native_listing(&resolution, &listing), Ok(()));
    }
}
