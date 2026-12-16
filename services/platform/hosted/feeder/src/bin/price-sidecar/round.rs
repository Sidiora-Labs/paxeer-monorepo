//! Start checks, the feed round and its retry plan: Chainflow tickers into
//! one `MsgSubmitPrices`, the account read with `abci_query` and the
//! broadcast with `broadcast_tx_sync` on the consensus RPC.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use layerx_oracle_feeder::chainflow::{FetchError, Ticker};
use layerx_oracle_feeder::cosmos_tx::{self, encode_tx, Observation, Submission};
use layerx_oracle_feeder::{address_word, hex_encode, Journal, Sequencer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::health::{lock, Metrics};
use crate::{now_ms, Config, MarketConfig};

/// Price feed precompile.
pub const PRICEFEED: [u8; 20] = {
    let mut address = [0; 20];
    address[18] = 0x10;
    address[19] = 0x20;
    address
};
/// `getValidatorByFeedAccount(address)`.
pub const GET_VALIDATOR_BY_FEED_ACCOUNT_SELECTOR: [u8; 4] = [0x00, 0x7e, 0xb8, 0x55];
/// gRPC query path of the auth module's account query.
pub const ACCOUNT_QUERY_PATH: &str = "/cosmos.auth.v1beta1.Query/Account";
pub const OBSERVATION_QUERY_PATH: &str = "/paxprotocol.paxchain.pricefeed.Query/Observation";
const BASE_ACCOUNT_TYPE_URL: &str = "/cosmos.auth.v1beta1.BaseAccount";
const PRICEFEED_CODESPACE: &str = "pricefeed";
const CODE_NOT_VALIDATOR: u64 = 5;
const CODE_UNREGISTERED_FEEDER: u64 = 10;
const CODE_RATE_LIMITED: u64 = 11;
/// Text of the auth signature check's sequence refusal.
const SEQUENCE_MISMATCH: &str = "account sequence mismatch";
pub const PENDING_SUBMISSION_BLOCK_LIMIT: u64 = 10;

enum TxLookup {
    Found(Value),
    NotFound,
    NotServed,
}

/// JSON-RPC clients of the consensus RPC and the EVM RPC.
pub struct Rpc {
    agent: ureq::Agent,
    consensus_url: String,
    evm: Sequencer,
}

impl Rpc {
    /// # Errors
    /// Refuses endpoints that are not http or https URLs.
    pub fn new(agent: ureq::Agent, consensus_url: String, evm_url: String) -> Result<Self, String> {
        if !consensus_url.starts_with("https://") && !consensus_url.starts_with("http://") {
            return Err("consensus RPC endpoint must be an http or https URL".to_owned());
        }
        let evm = Sequencer::new(agent.clone(), evm_url)
            .map_err(|_| "EVM RPC endpoint must be an http or https URL".to_owned())?;
        Ok(Self {
            agent,
            consensus_url,
            evm,
        })
    }

    /// Posts one consensus JSON-RPC call and returns the response body.
    ///
    /// # Errors
    /// Transport failures and HTTP statuses other than 200.
    fn consensus(&self, method: &str, params: &Value) -> Result<String, String> {
        let request = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let mut response = self
            .agent
            .post(&self.consensus_url)
            .config()
            .http_status_as_error(false)
            .build()
            .send_json(&request)
            .map_err(|e| format!("{method}: {e}"))?;
        let status = response.status().as_u16();
        if status != 200 {
            return Err(format!("{method}: status {status}"));
        }
        response
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("{method}: {e}"))
    }

    /// `abci_query` of the auth account of `feeder` (bech32) at the latest height.
    ///
    /// # Errors
    /// Transport failures.
    pub fn query_account(&self, feeder: &str) -> Result<String, String> {
        let mut data = vec![0x0a];
        put_varint(&mut data, feeder.len() as u64);
        data.extend_from_slice(feeder.as_bytes());
        self.consensus(
            "abci_query",
            &json!({
                "path": ACCOUNT_QUERY_PATH,
                "data": hex_encode(&data),
                "height": "0",
                "prove": false,
            }),
        )
    }

    /// Reads a validator observation at an explicit committed height.
    ///
    /// # Errors
    /// Returns transport failures from the consensus RPC.
    pub fn query_observation(
        &self,
        market_id: u64,
        validator: &str,
        height: u64,
    ) -> Result<String, String> {
        self.consensus(
            "abci_query",
            &json!({
                "path": OBSERVATION_QUERY_PATH,
                "data": hex_encode(&observation_request(market_id, validator)),
                "height": height.to_string(),
                "prove": false,
            }),
        )
    }

    /// `broadcast_tx_sync` of the `TxRaw` bytes.
    ///
    /// # Errors
    /// Transport failures.
    pub fn broadcast(&self, tx: &[u8]) -> Result<String, String> {
        self.consensus("broadcast_tx_sync", &json!({"tx": STANDARD.encode(tx)}))
    }

    fn lookup_tx(&self, hash: &str) -> Result<TxLookup, String> {
        let body = self.consensus("tx", &json!({"hash": hash.to_uppercase(), "prove": false}))?;
        let answer: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
        if let Some(error) = answer.get("error") {
            if error.get("code").and_then(Value::as_i64) == Some(-32603)
                && error
                    .get("data")
                    .and_then(Value::as_str)
                    .is_some_and(|data| {
                        data == "transaction querying is disabled"
                            || data.starts_with("transaction querying is disabled ")
                    })
            {
                return Ok(TxLookup::NotServed);
            }
            let expected = format!("tx ({hash}) not found");
            if error.get("code").and_then(Value::as_i64) == Some(-32603)
                && error
                    .get("data")
                    .and_then(Value::as_str)
                    .is_some_and(|data| {
                        data.eq_ignore_ascii_case(&expected)
                            || data.eq_ignore_ascii_case(&format!("{expected}, err: %!w(<nil>)"))
                    })
            {
                return Ok(TxLookup::NotFound);
            }
            return Err(format!("tx lookup: {error}"));
        }
        result_of(answer).map(TxLookup::Found)
    }

    fn mempool_contains(&self, hash: &str) -> Result<bool, String> {
        let mut page = 1u64;
        let mut read = 0u64;
        let mut total = None;
        loop {
            let body =
                self.consensus("unconfirmed_txs", &json!({"page": page, "per_page": 100}))?;
            let result = rpc_result(&body)?;
            let page_total =
                json_u64(result.get("total")).ok_or("unconfirmed_txs: missing total")?;
            if total.is_some_and(|total| total != page_total) {
                return Err("unconfirmed_txs: changing mempool; submission fate unknown".to_owned());
            }
            total = Some(page_total);
            let txs = match result.get("txs") {
                Some(Value::Array(txs)) => txs.as_slice(),
                Some(Value::Null) => &[],
                _ => return Err("unconfirmed_txs: missing transactions".to_owned()),
            };
            read = read
                .checked_add(txs.len() as u64)
                .ok_or("unconfirmed_txs: transaction count overflow")?;
            if read > page_total || txs.len() > 100 || (txs.is_empty() && read < page_total) {
                return Err(
                    "unconfirmed_txs: incomplete mempool; submission fate unknown".to_owned(),
                );
            }
            for tx in txs {
                let bytes = STANDARD
                    .decode(tx.as_str().ok_or("unconfirmed_txs: invalid bytes")?)
                    .map_err(|e| e.to_string())?;
                if hex_encode(&Sha256::digest(bytes)) == hash {
                    return Ok(true);
                }
            }
            if read == page_total {
                break;
            }
            page += 1;
        }
        Ok(false)
    }

    /// `eth_call` of `data` on 0x1020 at the latest block; returns the hex answer.
    ///
    /// # Errors
    /// Transport failures, JSON-RPC errors and a non-string answer.
    pub fn call_pricefeed(&self, data: &[u8]) -> Result<String, String> {
        let answer = self.evm.call(
            "eth_call",
            &json!([{
                "to": format!("0x{}", hex_encode(&PRICEFEED)),
                "data": format!("0x{}", hex_encode(data)),
            }, "latest"]),
        )?;
        answer
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| "eth_call: malformed result".to_owned())
    }
}

fn put_varint(out: &mut Vec<u8>, mut value: u64) {
    while value >= 0x80 {
        out.push((value.to_le_bytes()[0] & 0x7f) | 0x80);
        value >>= 7;
    }
    out.push(value.to_le_bytes()[0]);
}

fn address_arg(address: &[u8; 20]) -> [u8; 32] {
    let mut word = [0; 32];
    word[12..].copy_from_slice(address);
    word
}

/// `getValidatorByFeedAccount(feedAccount)` calldata.
#[must_use]
pub fn validator_by_feed_account_call(feed_account: &[u8; 20]) -> Vec<u8> {
    let mut data = GET_VALIDATOR_BY_FEED_ACCOUNT_SELECTOR.to_vec();
    data.extend_from_slice(&address_arg(feed_account));
    data
}

#[must_use]
pub fn observation_request(market_id: u64, validator: &str) -> Vec<u8> {
    let mut data = Vec::new();
    if market_id != 0 {
        data.push(0x08);
        put_varint(&mut data, market_id);
    }
    data.push(0x12);
    put_varint(&mut data, validator.len() as u64);
    data.extend_from_slice(validator.as_bytes());
    data
}

/// Refuses to start unless `getValidatorByFeedAccount` answered `validator`.
///
/// # Errors
/// Names the feed account, the configured validator and the answer.
pub fn check_registration(
    answer: &str,
    validator: &[u8; 20],
    feed_account: &[u8; 20],
) -> Result<(), String> {
    let registered = address_word(answer)?;
    if &registered == validator {
        Ok(())
    } else {
        Err(format!(
            "feed account 0x{} is not registered to validator 0x{}: getValidatorByFeedAccount answered 0x{}",
            hex_encode(feed_account),
            hex_encode(validator),
            hex_encode(&registered)
        ))
    }
}

/// Auth account of the feed key as `abci_query` answered it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Account {
    pub number: u64,
    pub sequence: u64,
    /// Height the query was answered at.
    pub height: u64,
}

enum Field<'a> {
    Varint(u64),
    Bytes(&'a [u8]),
}

fn read_varint(bytes: &[u8], at: &mut usize) -> Result<u64, String> {
    let mut value = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = *bytes.get(*at).ok_or("truncated varint")?;
        *at += 1;
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err("varint over 64 bits".to_owned())
}

fn fields(bytes: &[u8]) -> Result<Vec<(u64, Field<'_>)>, String> {
    let mut out = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        let key = read_varint(bytes, &mut at)?;
        let field = match key & 7 {
            0 => Field::Varint(read_varint(bytes, &mut at)?),
            2 => {
                let len =
                    usize::try_from(read_varint(bytes, &mut at)?).map_err(|_| "length overflow")?;
                let end = at.checked_add(len).ok_or("length overflow")?;
                let value = bytes.get(at..end).ok_or("truncated field")?;
                at = end;
                Field::Bytes(value)
            }
            1 => {
                at = at
                    .checked_add(8)
                    .filter(|end| *end <= bytes.len())
                    .ok_or("truncated field")?;
                continue;
            }
            5 => {
                at = at
                    .checked_add(4)
                    .filter(|end| *end <= bytes.len())
                    .ok_or("truncated field")?;
                continue;
            }
            wire => return Err(format!("unsupported wire type {wire}")),
        };
        out.push((key >> 3, field));
    }
    Ok(out)
}

fn bytes_field<'a>(fields: &[(u64, Field<'a>)], number: u64) -> Option<&'a [u8]> {
    fields.iter().rev().find_map(|(n, field)| match field {
        Field::Bytes(value) if *n == number => Some(*value),
        _ => None,
    })
}

fn varint_field(fields: &[(u64, Field<'_>)], number: u64) -> u64 {
    fields
        .iter()
        .rev()
        .find_map(|(n, field)| match field {
            Field::Varint(value) if *n == number => Some(*value),
            _ => None,
        })
        .unwrap_or(0)
}

fn rpc_result(body: &str) -> Result<Value, String> {
    result_of(serde_json::from_str(body).map_err(|e| format!("rpc answer: {e}"))?)
}

fn result_of(mut answer: Value) -> Result<Value, String> {
    if let Some(error) = answer.get("error") {
        return Err(format!("rpc error: {error}"));
    }
    answer
        .get_mut("result")
        .map(Value::take)
        .ok_or_else(|| "rpc answer without a result".to_owned())
}

fn json_u64(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::String(text) => text.parse().ok(),
        Value::Number(number) => number.as_u64(),
        _ => None,
    }
}

/// Reads the `abci_query` answer of the account query of `feeder`.
///
/// # Errors
/// Refuses a failed query, a malformed answer, an account other than a base
/// account and an account of another address.
pub fn parse_account(body: &str, feeder: &str) -> Result<Account, String> {
    let result = rpc_result(body)?;
    let response = result.get("response").ok_or("abci_query: no response")?;
    let code = json_u64(response.get("code")).unwrap_or(0);
    if code != 0 {
        return Err(format!(
            "abci_query: code {code} {}: {}",
            response
                .get("codespace")
                .and_then(Value::as_str)
                .unwrap_or(""),
            response.get("log").and_then(Value::as_str).unwrap_or("")
        ));
    }
    let height = json_u64(response.get("height")).ok_or("abci_query: malformed height")?;
    let value = STANDARD
        .decode(
            response
                .get("value")
                .and_then(Value::as_str)
                .ok_or("abci_query: no value")?,
        )
        .map_err(|e| format!("abci_query: value: {e}"))?;
    let response_fields = fields(&value)?;
    let any = fields(bytes_field(&response_fields, 1).ok_or("abci_query: no account")?)?;
    let type_url = bytes_field(&any, 1).unwrap_or_default();
    if type_url != BASE_ACCOUNT_TYPE_URL.as_bytes() {
        return Err(format!(
            "feed account is a {}, not a base account",
            String::from_utf8_lossy(type_url)
        ));
    }
    let account = fields(bytes_field(&any, 2).unwrap_or_default())?;
    if bytes_field(&account, 1) != Some(feeder.as_bytes()) {
        return Err(format!("abci_query answered another account than {feeder}"));
    }
    Ok(Account {
        number: varint_field(&account, 3),
        sequence: varint_field(&account, 4),
        height,
    })
}

/// Decodes an observation sequence from a query at the requested height.
///
/// # Errors
/// Refuses failed queries, malformed observations and mismatched heights.
pub fn parse_observation(body: &str, requested_height: u64) -> Result<u64, String> {
    let result = rpc_result(body)?;
    let response = result.get("response").ok_or("abci_query: no response")?;
    let height = json_u64(response.get("height")).ok_or("abci_query: malformed height")?;
    if height != requested_height {
        return Err(format!(
            "abci_query: observation height {height}, requested {requested_height}"
        ));
    }
    let code = match response.get("code") {
        None => 0,
        Some(value) => json_u64(Some(value)).ok_or("abci_query: malformed code")?,
    };
    let codespace = response
        .get("codespace")
        .and_then(Value::as_str)
        .unwrap_or("");
    if code == 22 && codespace == "sdk" {
        return Ok(0);
    }
    if code != 0 {
        return Err(format!(
            "abci_query: code {code} {codespace}: {}",
            response.get("log").and_then(Value::as_str).unwrap_or("")
        ));
    }
    let value = STANDARD
        .decode(
            response
                .get("value")
                .and_then(Value::as_str)
                .ok_or("abci_query: no value")?,
        )
        .map_err(|e| format!("abci_query: value: {e}"))?;
    let response_fields = fields(&value)?;
    if response_fields
        .iter()
        .any(|(number, field)| *number == 1 && !matches!(field, Field::Varint(_)))
    {
        return Err("abci_query: malformed observation sequence".to_owned());
    }
    Ok(varint_field(&response_fields, 1))
}

/// What a `broadcast_tx_sync` answered, or why no answer came.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    Submitted { hash: String },
    Committed { hash: String, height: u64 },
    Failed,
    Evicted,
    SequenceMismatch(String),
    RateLimited,
    UnregisteredFeeder,
    NotValidator,
    Refused(String),
    Transport(String),
}

/// Result of reconciling the oldest pending submissions.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ReconcileReport {
    /// Whether the node reads needed to decide the available fates succeeded.
    pub could_read: bool,
    /// Whether the oldest pending submission still has an open fate.
    pub fate_open: bool,
}

impl Outcome {
    fn refuses_ahead_sequence(&self, next_sequence: u64) -> bool {
        let Self::SequenceMismatch(log) = self else {
            return false;
        };
        let Some((_, numbers)) = log.split_once("account sequence mismatch, expected ") else {
            return false;
        };
        let Some((expected, got)) = numbers.split_once(", got ") else {
            return false;
        };
        let expected = expected.parse::<u64>();
        let got = got.split(':').next().unwrap_or(got).trim().parse::<u64>();
        matches!((expected, got), (Ok(expected), Ok(got)) if expected < got && got.saturating_add(1) == next_sequence)
    }

    /// Metric label of the outcome.
    #[must_use]
    pub fn label(&self) -> &'static str {
        match self {
            Self::Submitted { .. } => "submitted",
            Self::Committed { .. } => "committed",
            Self::Failed => "failed",
            Self::Evicted => "evicted",
            Self::SequenceMismatch(_) => "sequence_mismatch",
            Self::RateLimited => "rate_limited",
            Self::UnregisteredFeeder => "unregistered_feeder",
            Self::NotValidator => "not_validator",
            Self::Refused(_) => "refused",
            Self::Transport(_) => "transport",
        }
    }
}

/// Classifies a `broadcast_tx_sync` response body.
#[must_use]
pub fn parse_broadcast(body: &str) -> Outcome {
    let answer = match serde_json::from_str::<Value>(body) {
        Ok(answer) => answer,
        Err(error) => return Outcome::Transport(format!("broadcast_tx_sync: {error}")),
    };
    let result = match result_of(answer) {
        Ok(result) => result,
        Err(error) => return Outcome::Refused(error),
    };
    let Some(code) = json_u64(result.get("code")) else {
        return Outcome::Refused("broadcast_tx_sync: answer without a code".to_owned());
    };
    let log = result.get("log").and_then(Value::as_str).unwrap_or("");
    let codespace = result
        .get("codespace")
        .and_then(Value::as_str)
        .unwrap_or("");
    match (code, codespace) {
        (0, _) => {
            let hash = result.get("hash").and_then(Value::as_str).unwrap_or("");
            if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                Outcome::Refused("broadcast_tx_sync: invalid submitted hash".to_owned())
            } else {
                Outcome::Submitted {
                    hash: hash.to_ascii_lowercase(),
                }
            }
        }
        (CODE_NOT_VALIDATOR, PRICEFEED_CODESPACE) => Outcome::NotValidator,
        (CODE_UNREGISTERED_FEEDER, PRICEFEED_CODESPACE) => Outcome::UnregisteredFeeder,
        (CODE_RATE_LIMITED, PRICEFEED_CODESPACE) => Outcome::RateLimited,
        _ if log.contains(SEQUENCE_MISMATCH) => Outcome::SequenceMismatch(log.to_owned()),
        _ => Outcome::Refused(format!("code {code} {codespace}: {log}")),
    }
}

/// One broadcast attempt: wait `delay_ms`, re-read the account first when `reread`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Attempt {
    pub delay_ms: u64,
    pub reread: bool,
}

/// Retry rule of one round: a sequence mismatch re-reads the account and
/// retries once, a transport failure retries after a doubling backoff up to
/// `max_attempts` attempts, every other outcome ends the round.
#[derive(Clone, Debug)]
pub struct RetryPlan {
    backoff_ms: u64,
    max_attempts: u32,
    attempts: u32,
    transport_failures: u32,
    reread: bool,
}

impl RetryPlan {
    #[must_use]
    pub fn new(backoff_ms: u64, max_attempts: u32) -> Self {
        Self {
            backoff_ms,
            max_attempts,
            attempts: 0,
            transport_failures: 0,
            reread: false,
        }
    }

    /// The next attempt after `last` (`None` before the first), or `None`
    /// when the round is over.
    pub fn next(&mut self, last: Option<&Outcome>) -> Option<Attempt> {
        let attempt = match last {
            None if self.attempts == 0 => Attempt {
                delay_ms: 0,
                reread: false,
            },
            Some(Outcome::Transport(_)) if self.attempts < self.max_attempts => {
                let doubling = 1u64
                    .checked_shl(self.transport_failures)
                    .unwrap_or(u64::MAX);
                self.transport_failures += 1;
                Attempt {
                    delay_ms: self.backoff_ms.saturating_mul(doubling),
                    reread: false,
                }
            }
            Some(Outcome::SequenceMismatch(_)) if !self.reread => {
                self.reread = true;
                Attempt {
                    delay_ms: 0,
                    reread: true,
                }
            }
            _ => return None,
        };
        self.attempts += 1;
        Some(attempt)
    }
}

fn read_observation(
    config: &Config,
    rpc: &Rpc,
    market: &MarketConfig,
    validator: &str,
    height: u64,
) -> Result<u64, String> {
    let mut plan = RetryPlan::new(config.retry_backoff_ms, config.retry_max_attempts);
    let mut last = None;
    while let Some(attempt) = plan.next(last.as_ref()) {
        thread::sleep(Duration::from_millis(attempt.delay_ms));
        match rpc
            .query_observation(market.market_id, validator, height)
            .and_then(|answer| parse_observation(&answer, height))
        {
            Err(error) if error.contains("rejected due to rate limit") => {
                last = Some(Outcome::Transport(error));
            }
            result => return result,
        }
    }
    match last {
        Some(Outcome::Transport(error)) => Err(error),
        _ => unreachable!("retry plan always starts with an observation read"),
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Pending {
    hash: String,
    tx: String,
    proposed_height: u64,
    journal: Journal,
}

impl Pending {
    fn observations_match(&self, committed: &Journal) -> bool {
        self.journal
            .markets
            .iter()
            .filter(|(_, record)| record.activity_id == self.hash)
            .all(|(symbol, proposed)| {
                committed
                    .markets
                    .get(symbol)
                    .is_some_and(|record| record.sequence == proposed.sequence)
            })
    }
}

#[derive(Debug, Default, Serialize)]
struct Progress {
    pending: Vec<Pending>,
    confirmed_height: u64,
    confirmed_ms: u64,
}

impl<'de> Deserialize<'de> for Progress {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        #[derive(Deserialize)]
        struct StoredProgress {
            #[serde(default)]
            pending: Option<Value>,
            #[serde(default)]
            confirmed_height: u64,
            #[serde(default)]
            confirmed_ms: u64,
        }

        let stored = StoredProgress::deserialize(deserializer)?;
        let pending = match stored.pending {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(entries)) => entries
                .into_iter()
                .map(|entry| serde_json::from_value(entry).map_err(serde::de::Error::custom))
                .collect::<Result<Vec<Pending>, D::Error>>()?,
            Some(entry @ Value::Object(_)) => {
                vec![serde_json::from_value(entry).map_err(serde::de::Error::custom)?]
            }
            Some(other) => {
                return Err(serde::de::Error::custom(format!(
                    "pending must be an object, array or null, got {other}"
                )))
            }
        };
        Ok(Self {
            pending,
            confirmed_height: stored.confirmed_height,
            confirmed_ms: stored.confirmed_ms,
        })
    }
}

impl Progress {
    fn load(dir: &Path) -> Result<Self, String> {
        match std::fs::read(dir.join("price-sidecar-progress.json")) {
            Ok(bytes) => {
                let progress: Self =
                    serde_json::from_slice(&bytes).map_err(|e| format!("progress: {e}"))?;
                for pending in &progress.pending {
                    let tx = STANDARD
                        .decode(&pending.tx)
                        .map_err(|e| format!("progress: {e}"))?;
                    if hex_encode(&Sha256::digest(tx)) != pending.hash {
                        return Err("progress: pending hash does not match signed bytes".to_owned());
                    }
                }
                Ok(progress)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(format!("progress: {e}")),
        }
    }

    fn store(&self, dir: &Path) -> Result<(), String> {
        use std::io::Write as _;
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec(self).map_err(|e| e.to_string())?;
        let temp = dir.join("price-sidecar-progress.json.tmp");
        let mut file = std::fs::File::create(&temp).map_err(|e| e.to_string())?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|e| e.to_string())?;
        std::fs::rename(temp, dir.join("price-sidecar-progress.json"))
            .map_err(|e| e.to_string())?;
        std::fs::File::open(dir)
            .and_then(|d| d.sync_all())
            .map_err(|e| e.to_string())
    }
}

/// The running sidecar: feed key, addresses and the journal of sequences.
pub struct Sidecar {
    secret: Zeroizing<[u8; 32]>,
    feed_account: [u8; 20],
    feeder: String,
    validator_operator: String,
    journal: Journal,
    progress: Progress,
    wait_for_pending: bool,
    stream: Option<layerx_oracle_feeder::stream::StreamSource>,
}

/// Checks the registration on 0x1020 and syncs every market's next sequence
/// to committed chain state, recovering any durable pending submission separately.
///
/// # Errors
/// Refuses a feed account not registered to the configured validator, failed
/// calls, malformed answers and journal failures.
pub fn start(
    config: &Config,
    rpc: &Rpc,
    secret: Zeroizing<[u8; 32]>,
    state_dir: &Path,
) -> Result<Sidecar, String> {
    let validator = config.validator()?;
    let feed_account = config.feed_account()?;
    check_registration(
        &rpc.call_pricefeed(&validator_by_feed_account_call(&feed_account))?,
        &validator,
        &feed_account,
    )?;
    let journal = Journal::load(state_dir, 0)?;
    let mut sidecar = Sidecar::new(secret, feed_account, validator, journal);
    sidecar.progress = Progress::load(state_dir)?;
    if sidecar.progress.pending.is_empty() {
        sidecar.sync_committed(config, rpc, state_dir)?;
    } else if let Some(last) = sidecar.progress.pending.last() {
        sidecar.journal = last.journal.clone();
    }
    Ok(sidecar)
}

impl Sidecar {
    #[must_use]
    pub fn new(
        secret: Zeroizing<[u8; 32]>,
        feed_account: [u8; 20],
        validator: [u8; 20],
        journal: Journal,
    ) -> Self {
        Self {
            secret,
            feed_account,
            feeder: cosmos_tx::feed_account(&feed_account),
            validator_operator: cosmos_tx::validator_operator(&validator),
            journal,
            progress: Progress::default(),
            wait_for_pending: false,
            stream: None,
        }
    }

    #[must_use]
    pub fn pending_count(&self) -> usize {
        self.progress.pending.len()
    }

    pub fn set_stream(&mut self, stream: layerx_oracle_feeder::stream::StreamSource) {
        self.stream = Some(stream);
    }

    fn read_account(&self, rpc: &Rpc) -> Result<Account, String> {
        let account = parse_account(&rpc.query_account(&self.feeder)?, &self.feeder)?;
        if account.height < self.progress.confirmed_height {
            return Err("account query is behind the confirmed transaction height".to_owned());
        }
        Ok(account)
    }

    fn read_observations_from(
        &self,
        config: &Config,
        rpc: &Rpc,
        account: Account,
        mut journal: Journal,
    ) -> Result<Journal, String> {
        journal.next_account_sequence = account.sequence;
        let height = account.height;
        let next = AtomicUsize::new(0);
        let (sender, receiver) = mpsc::channel();
        thread::scope(|scope| {
            let handles: Vec<_> = (0..config
                .max_committed_reads_in_flight
                .min(config.markets.len()))
                .map(|_| {
                    scope.spawn(|| {
                        while let Some((index, market)) = {
                            let index = next.fetch_add(1, Ordering::Relaxed);
                            config.markets.get(index).map(|market| (index, market))
                        } {
                            let result = read_observation(
                                config,
                                rpc,
                                market,
                                &self.validator_operator,
                                height,
                            );
                            if sender.send((index, result)).is_err() {
                                break;
                            }
                        }
                    })
                })
                .collect();
            for handle in handles {
                let _ = handle.join();
            }
        });
        let mut sequences = vec![Err("observation read panicked".to_owned()); config.markets.len()];
        for (index, sequence) in receiver.try_iter() {
            sequences[index] = sequence;
        }
        for (market, sequence) in config.markets.iter().zip(sequences) {
            let sequence = sequence?;
            let record = journal.markets.entry(market.symbol.clone()).or_default();
            if record.sequence != sequence {
                *record = layerx_oracle_feeder::MarketRecord::default();
            }
            record.sequence = sequence;
        }
        Ok(journal)
    }

    fn read_observations(
        &self,
        config: &Config,
        rpc: &Rpc,
        account: Account,
    ) -> Result<Journal, String> {
        self.read_observations_from(config, rpc, account, self.journal.clone())
    }

    fn read_committed(&self, config: &Config, rpc: &Rpc) -> Result<(Account, Journal), String> {
        let account = self.read_account(rpc)?;
        let journal = self.read_observations(config, rpc, account)?;
        Ok((account, journal))
    }

    fn sync_committed(&mut self, config: &Config, rpc: &Rpc, dir: &Path) -> Result<(), String> {
        let (_, journal) = self.read_committed(config, rpc)?;
        journal.store(dir)?;
        self.journal = journal;
        Ok(())
    }

    fn committed_outcome(&mut self, pending: &Pending, result: &Value) -> Result<Outcome, String> {
        #[derive(Deserialize)]
        struct ExecutionResult {
            #[serde(default)]
            code: u32,
        }
        let hash = result
            .get("hash")
            .and_then(Value::as_str)
            .ok_or("tx: no hash")?;
        let tx = result
            .get("tx")
            .and_then(Value::as_str)
            .ok_or("tx: no bytes")?;
        if !hash.eq_ignore_ascii_case(&pending.hash) || tx != pending.tx {
            return Err("tx lookup does not match pending transaction".to_owned());
        }
        let height = json_u64(result.get("height"))
            .filter(|h| *h > 0)
            .ok_or("tx: invalid committed height")?;
        let execution: ExecutionResult = serde_json::from_value(
            result
                .get("tx_result")
                .cloned()
                .ok_or("tx: missing execution result")?,
        )
        .map_err(|e| format!("tx: invalid execution result: {e}"))?;
        Ok(if execution.code == 0 {
            self.journal = pending.journal.clone();
            self.progress.confirmed_height = height;
            self.progress.confirmed_ms = now_ms();
            Outcome::Committed {
                hash: pending.hash.clone(),
                height,
            }
        } else {
            Outcome::Failed
        })
    }

    /// Reconciles durable submissions with committed execution and the mempool.
    ///
    /// # Errors
    /// Returns an error when the account, transaction lookup, mempool response,
    /// or persisted progress cannot be validated.
    pub fn reconcile(
        &mut self,
        config: &Config,
        rpc: &Rpc,
        metrics: &Mutex<Metrics>,
        dir: &Path,
    ) -> Result<ReconcileReport, String> {
        lock(metrics).confirmed(self.progress.confirmed_height, self.progress.confirmed_ms);
        let mut committed_read = false;
        loop {
            let Some(pending) = self.progress.pending.first().cloned() else {
                if self.progress.confirmed_height == 0 && !committed_read {
                    self.sync_committed(config, rpc, dir)?;
                }
                lock(metrics).clear_pending();
                self.wait_for_pending = false;
                return Ok(ReconcileReport {
                    could_read: true,
                    fate_open: false,
                });
            };
            lock(metrics).pending(
                &pending.hash,
                pending.proposed_height,
                self.progress.pending.len(),
            );
            let mut committed_journal = None;
            let outcome = match rpc.lookup_tx(&pending.hash)? {
                TxLookup::Found(result) => self.committed_outcome(&pending, &result)?,
                TxLookup::NotServed => {
                    let account = self.read_account(rpc)?;
                    if account.sequence < pending.journal.next_account_sequence
                        && account.height.saturating_sub(pending.proposed_height)
                            < config.pending_submission_block_limit
                    {
                        return Ok(ReconcileReport {
                            could_read: true,
                            fate_open: true,
                        });
                    }
                    let committed_base = Journal::load(dir, 0)?;
                    let committed =
                        self.read_observations_from(config, rpc, account, committed_base)?;
                    committed_read = true;
                    committed_journal = Some(committed.clone());
                    if account.sequence >= pending.journal.next_account_sequence {
                        if pending.observations_match(&committed) {
                            self.journal = pending.journal.clone();
                            self.progress.confirmed_height = account.height;
                            self.progress.confirmed_ms = now_ms();
                            Outcome::Committed {
                                hash: pending.hash,
                                height: account.height,
                            }
                        } else {
                            Outcome::Failed
                        }
                    } else {
                        Outcome::Evicted
                    }
                }
                TxLookup::NotFound => {
                    if rpc.mempool_contains(&pending.hash)? {
                        return Ok(ReconcileReport {
                            could_read: true,
                            fate_open: true,
                        });
                    }
                    if !matches!(rpc.lookup_tx(&pending.hash)?, TxLookup::NotFound) {
                        return Err(
                            "transaction committed during mempool reconciliation; retry lookup"
                                .to_owned(),
                        );
                    }
                    Outcome::Evicted
                }
            };

            if !matches!(outcome, Outcome::Committed { .. }) {
                self.journal = committed_journal.unwrap_or(Journal::load(dir, 0)?);
            }
            let journal_for_store = self.journal.clone();
            self.progress.pending.remove(0);
            if let Some(next) = self.progress.pending.last() {
                self.journal = next.journal.clone();
            }
            self.progress.store(dir)?;
            journal_for_store.store(dir)?;
            let outcome_ms = if matches!(outcome, Outcome::Committed { .. }) {
                self.progress.confirmed_ms
            } else {
                now_ms()
            };
            lock(metrics).submission(&outcome, 0, outcome_ms);

            if matches!(outcome, Outcome::Evicted) {
                // An evicted account sequence is never spent. Every later
                // transaction carries a gap and therefore has the same fate.
                while self.progress.pending.pop().is_some() {
                    lock(metrics).submission(&Outcome::Evicted, 0, now_ms());
                }
                self.journal = journal_for_store;
                self.progress.store(dir)?;
                lock(metrics).clear_pending();
                self.wait_for_pending = false;
                return Ok(ReconcileReport {
                    could_read: true,
                    fate_open: false,
                });
            }
        }
    }

    /// The observations of the markets that produced a ticker, each with its
    /// next sequence, spent in the journal; `None` when no market did.
    /// Failures and observation times are counted in `metrics`.
    pub fn collect(
        &mut self,
        results: &[(&MarketConfig, Result<Ticker, FetchError>)],
        metrics: &mut Metrics,
    ) -> Option<Vec<Observation>> {
        let mut observations = Vec::with_capacity(results.len());
        for (market, result) in results {
            match result {
                Ok(ticker) => {
                    metrics.observed(&market.symbol, ticker.observed_at_ms);
                    let sequence = self.journal.next_observation_sequence(&market.symbol);
                    let record = self
                        .journal
                        .markets
                        .entry(market.symbol.clone())
                        .or_default();
                    record.sequence = sequence;
                    record.price.clone_from(&ticker.index_price);
                    record.observed_at = ticker.observed_at_ms;
                    record.activity_id.clear();
                    observations.push(Observation {
                        market_id: market.market_id,
                        sequence,
                        index_price: ticker.index_price.clone(),
                        mark_price: ticker.mark_price.clone(),
                        source_timestamp_ms: ticker.observed_at_ms,
                    });
                }
                Err(error) => {
                    metrics.fetch_error(&market.symbol, error.kind());
                    eprintln!("price-sidecar: {} {error:?}", market.symbol);
                }
            }
        }
        (!observations.is_empty()).then_some(observations)
    }

    /// The submission of `observations` over `account`: the account sequence
    /// is the larger of the chain's and the journal's.
    #[must_use]
    pub fn next_submission(
        &self,
        config: &Config,
        account: Account,
        observations: Vec<Observation>,
    ) -> Submission {
        Submission {
            chain_id: config.chain_id.clone(),
            account_number: account.number,
            sequence: account.sequence.max(self.journal.next_account_sequence),
            gas_limit: config.gas_limit,
            feed_account: self.feed_account,
            observations,
        }
    }

    /// Reserves sequences in memory for a submitted transaction; these are
    /// persisted as pending, never as confirmed execution.
    pub fn record_broadcast(
        &mut self,
        config: &Config,
        submission: &Submission,
        outcome: &Outcome,
    ) {
        if let Outcome::Submitted { hash } = outcome {
            self.journal.next_account_sequence = submission.sequence.saturating_add(1);
            for observation in &submission.observations {
                let record = config
                    .markets
                    .iter()
                    .find(|market| market.market_id == observation.market_id)
                    .and_then(|market| self.journal.markets.get_mut(&market.symbol));
                if let Some(record) = record {
                    record.sequence = observation.sequence;
                    record.price.clone_from(&observation.index_price);
                    record.observed_at = observation.source_timestamp_ms;
                    record.activity_id.clone_from(hash);
                }
            }
        }
    }

    fn submission_account(&self, rpc: &Rpc) -> Result<Account, Outcome> {
        let body = rpc
            .query_account(&self.feeder)
            .map_err(Outcome::Transport)?;
        parse_account(&body, &self.feeder).map_err(Outcome::Refused)
    }

    fn attempt(
        &mut self,
        config: &Config,
        rpc: &Rpc,
        observations: &[Observation],
        account: &mut Option<Result<Account, Outcome>>,
        pending_index: &mut Option<usize>,
        state_dir: &Path,
    ) -> Result<Outcome, String> {
        if let Some(index) = *pending_index {
            let pending = self
                .progress
                .pending
                .get(index)
                .ok_or("pending submission disappeared during retry")?;
            let tx = STANDARD.decode(&pending.tx).map_err(|e| e.to_string())?;
            return Ok(rpc
                .broadcast(&tx)
                .map_or_else(Outcome::Transport, |body| parse_broadcast(&body)));
        }
        let read = match account
            .take()
            .unwrap_or_else(|| self.submission_account(rpc))
        {
            Ok(read) => read,
            Err(outcome) => return Ok(outcome),
        };
        *account = Some(Ok(read));
        let submission = self.next_submission(config, read, observations.to_vec());
        let tx = match encode_tx(&self.secret, &submission) {
            Ok(tx) => tx,
            Err(error) => return Ok(Outcome::Refused(error)),
        };
        let hash = hex_encode(&Sha256::digest(&tx));
        self.record_broadcast(
            config,
            &submission,
            &Outcome::Submitted { hash: hash.clone() },
        );
        self.progress.pending.push(Pending {
            hash,
            tx: STANDARD.encode(&tx),
            proposed_height: read.height.saturating_add(1),
            journal: self.journal.clone(),
        });
        *pending_index = Some(self.progress.pending.len() - 1);
        // Persist the exact signed bytes before the network can admit them.
        self.progress.store(state_dir)?;
        Ok(rpc
            .broadcast(&tx)
            .map_or_else(Outcome::Transport, |body| parse_broadcast(&body)))
    }

    fn report_submission(
        &self,
        outcome: &Outcome,
        pending_index: Option<usize>,
        metrics: &Mutex<Metrics>,
        target_height: u64,
        observation_count: usize,
    ) -> Result<(), String> {
        match outcome {
            Outcome::Submitted { hash } => {
                if let Some(pending) =
                    pending_index.and_then(|index| self.progress.pending.get(index))
                {
                    if !hash.eq_ignore_ascii_case(&pending.hash) {
                        return Err("broadcast hash does not match signed transaction".to_owned());
                    }
                    lock(metrics).pending(
                        &pending.hash,
                        pending.proposed_height,
                        self.progress.pending.len(),
                    );
                }
                eprintln!(
                        "price-sidecar: submitted {hash}, {observation_count} observations, proposed target height {target_height}"
                    );
            }
            other => eprintln!("price-sidecar: submission {}: {other:?}", other.label()),
        }
        Ok(())
    }

    /// Submits observations with the current account and market sequences.
    ///
    /// # Errors
    /// Returns an error if a prior submission is pending or the account,
    /// transaction, or durable progress cannot be prepared.
    pub fn submit(
        &mut self,
        config: &Config,
        rpc: &Rpc,
        observations: &[Observation],
        metrics: &Mutex<Metrics>,
        state_dir: &Path,
    ) -> Result<(), String> {
        self.submit_with_account(config, rpc, observations, metrics, state_dir, None)
    }

    fn submit_with_account(
        &mut self,
        config: &Config,
        rpc: &Rpc,
        observations: &[Observation],
        metrics: &Mutex<Metrics>,
        state_dir: &Path,
        mut account: Option<Result<Account, Outcome>>,
    ) -> Result<(), String> {
        if self.wait_for_pending && !self.progress.pending.is_empty() {
            return Ok(());
        }
        let mut observations = observations.to_vec();
        let mut plan = RetryPlan::new(config.retry_backoff_ms, config.retry_max_attempts);
        let mut pending_index: Option<usize> = None;
        let mut last = None;
        while let Some(attempt) = plan.next(last.as_ref()) {
            thread::sleep(Duration::from_millis(attempt.delay_ms));
            if attempt.reread {
                let pending_hash = pending_index
                    .and_then(|index| self.progress.pending.get(index))
                    .map(|pending| pending.hash.clone());
                let report = self.reconcile(config, rpc, metrics, state_dir)?;
                if !report.could_read {
                    break;
                }
                pending_index = pending_hash.and_then(|hash| {
                    self.progress
                        .pending
                        .iter()
                        .position(|pending| pending.hash == hash)
                });
                for observation in &mut observations {
                    let market = config
                        .markets
                        .iter()
                        .find(|market| market.market_id == observation.market_id)
                        .ok_or("submission contains an unconfigured market")?;
                    observation.sequence = self.journal.next_observation_sequence(&market.symbol);
                }
                account = None;
            }
            let outcome = self.attempt(
                config,
                rpc,
                &observations,
                &mut account,
                &mut pending_index,
                state_dir,
            )?;
            let target_height = pending_index
                .and_then(|index| self.progress.pending.get(index))
                .map_or_else(
                    || {
                        account
                            .as_ref()
                            .and_then(|read| read.as_ref().ok())
                            .map_or(0, |read| read.height.saturating_add(1))
                    },
                    |pending| pending.proposed_height,
                );
            if let Some(pending) = pending_index.and_then(|index| self.progress.pending.get(index))
            {
                lock(metrics).pending(
                    &pending.hash,
                    pending.proposed_height,
                    self.progress.pending.len(),
                );
            }
            lock(metrics).submission(&outcome, target_height, now_ms());
            self.report_submission(
                &outcome,
                pending_index,
                metrics,
                target_height,
                observations.len(),
            )?;
            if let Some(index) = pending_index {
                let pending = &self.progress.pending[index];
                if outcome.refuses_ahead_sequence(pending.journal.next_account_sequence) {
                    self.progress.pending.remove(index);
                    let journal = match self.progress.pending.last() {
                        Some(previous) => previous.journal.clone(),
                        None => Journal::load(state_dir, 0)?,
                    };
                    self.journal = journal;
                    self.wait_for_pending = true;
                    self.progress.store(state_dir)?;
                    if let Some(pending) = self.progress.pending.last() {
                        lock(metrics).pending(
                            &pending.hash,
                            pending.proposed_height,
                            self.progress.pending.len(),
                        );
                        break;
                    }
                    lock(metrics).clear_pending();
                    pending_index = None;
                }
            }
            last = Some(outcome);
        }
        Ok(())
    }
}

/// One round: fetch every market in parallel, submit one transaction with
/// the markets that produced a ticker, none when every market failed.
///
/// # Errors
/// Refuses only journal write failures; fetch and broadcast failures are
/// counted and logged.
pub fn run_round(
    config: &Config,
    agent: &ureq::Agent,
    api_key: &str,
    rpc: &Rpc,
    sidecar: &mut Sidecar,
    metrics: &Mutex<Metrics>,
    state_dir: &Path,
) -> Result<(), String> {
    let report = match sidecar.reconcile(config, rpc, metrics, state_dir) {
        Ok(report) => report,
        Err(error) => {
            eprintln!("price-sidecar: reconciliation deferred: {error}");
            return Ok(());
        }
    };
    if !report.could_read {
        return Ok(());
    }
    if sidecar.pending_count() >= config.max_pending_submissions
        || (sidecar.wait_for_pending && sidecar.pending_count() != 0)
    {
        return Ok(());
    }
    // Reconciliation must succeed before polling. Once it has, the quote
    // requests and submission account read are independent network operations.
    let (polled, account) = thread::scope(|scope| {
        let fetch = scope.spawn(|| poll_round(config, agent, api_key));
        let account = sidecar.submission_account(rpc);
        let polled = fetch.join().unwrap_or_else(|_| {
            config
                .markets
                .iter()
                .map(|market| {
                    (
                        market,
                        Err(FetchError::Transport("fetch panicked".to_owned())),
                    )
                })
                .collect()
        });
        (polled, account)
    });
    let results = select_round(config, polled, sidecar.stream.as_ref());
    let observations = {
        let mut metrics = lock(metrics);
        metrics.round();
        sidecar.collect(&results, &mut metrics)
    };
    let Some(observations) = observations else {
        return Ok(());
    };
    sidecar.submit_with_account(
        config,
        rpc,
        &observations,
        metrics,
        state_dir,
        Some(account),
    )
}

/// Polls each market and chooses its newest fresh source at round assembly time.
#[must_use]
pub fn fetch_round<'a>(
    config: &'a Config,
    agent: &ureq::Agent,
    api_key: &str,
    stream: Option<&layerx_oracle_feeder::stream::StreamSource>,
) -> Vec<(&'a MarketConfig, Result<Ticker, FetchError>)> {
    select_round(config, poll_round(config, agent, api_key), stream)
}

fn poll_round<'a>(
    config: &'a Config,
    agent: &ureq::Agent,
    api_key: &str,
) -> Vec<(&'a MarketConfig, Result<Ticker, FetchError>)> {
    thread::scope(|scope| {
        let handles: Vec<_> = config
            .markets
            .iter()
            .map(|market| {
                (
                    market,
                    scope.spawn(move || fetch_ticker(config, agent, &market.symbol, api_key)),
                )
            })
            .collect();
        handles
            .into_iter()
            .map(|(market, handle)| {
                let result = handle
                    .join()
                    .unwrap_or_else(|_| Err(FetchError::Transport("fetch panicked".to_owned())));
                (market, result)
            })
            .collect()
    })
}

fn select_round<'a>(
    config: &Config,
    results: Vec<(&'a MarketConfig, Result<Ticker, FetchError>)>,
    stream: Option<&layerx_oracle_feeder::stream::StreamSource>,
) -> Vec<(&'a MarketConfig, Result<Ticker, FetchError>)> {
    let now = now_ms();
    results
        .into_iter()
        .map(|(market, poll)| {
            let quote = stream.and_then(|source| {
                source
                    .cache
                    .fresh(&market.symbol, now, source.max_quote_age_ms)
            });
            (
                market,
                layerx_oracle_feeder::stream::newest_fresh(
                    quote,
                    poll,
                    now,
                    config.chainflow.max_quote_age_ms,
                ),
            )
        })
        .collect()
}

fn fetch_ticker(
    config: &Config,
    agent: &ureq::Agent,
    symbol: &str,
    api_key: &str,
) -> Result<Ticker, FetchError> {
    #[cfg(test)]
    {
        config.fetch_ticker_loopback(agent, symbol, api_key, now_ms)
    }
    #[cfg(not(test))]
    {
        config.fetch_ticker(agent, symbol, api_key, now_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use layerx_oracle_feeder::chainflow::{status_error, ChainflowConfig};
    use layerx_oracle_feeder::MarketRecord;

    const TICKER_BTC: &str = include_str!("../../../tests/fixtures/chainflow_ticker_btc.json");
    const FEEDER: &str = "pax10xcqpzrky6eff2g52qdye53xkk9jxkvra08ynt";
    const FEED_ACCOUNT: [u8; 20] = [
        0x79, 0xb0, 0x00, 0x88, 0x76, 0x26, 0xb2, 0x94, 0xa9, 0x14, 0x50, 0x1a, 0x4c, 0xd2, 0x26,
        0xb5, 0x8b, 0x23, 0x59, 0x83,
    ];
    const VALIDATOR: [u8; 20] = [0x22; 20];
    const NOW: u64 = 1_700_000_000_500;
    const ACCOUNT_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"response":{"code":0,"log":"","info":"","index":"0","key":null,"value":"ClQKIC9jb3Ntb3MuYXV0aC52MWJldGExLkJhc2VBY2NvdW50EjAKKnBheDEweGNxcHpya3k2ZWZmMmc1MnFkeWU1M3hrazlqeGt2cmEwOHludBgJIAM=","proofOps":null,"height":"811","codespace":""}}}"#;
    const ACCEPTED_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"code":0,"data":"","log":"[]","codespace":"","hash":"9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08"}}"#;
    const MISMATCH_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"code":32,"data":"","log":"account sequence mismatch, expected 4, got 3: incorrect account sequence","codespace":"sdk","hash":"9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08"}}"#;
    const NOT_VALIDATOR_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"code":5,"data":"","log":"not a bonded validator","codespace":"pricefeed","hash":"9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08"}}"#;
    const RATE_LIMITED_BODY: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"code":11,"data":"","log":"the validator has already submitted prices at this height","codespace":"pricefeed","hash":"9F86D081884C7D659A2FEAA0C55AD015A3BF4F1B2B0B822CD15D6C15B0F00A08"}}"#;
    const SYMBOLS: [&str; 18] = [
        "BTC", "ETH", "SOL", "AVAX", "LINK", "TSLA", "NVDA", "NAS100", "XAU", "SPX500", "GOOGL",
        "PAX", "SID", "HYPE", "XRP", "ASTER", "TRUMP", "BNB",
    ];

    fn config() -> Config {
        Config {
            chain_id: "test-1".to_owned(),
            validator: format!("0x{}", hex_encode(&VALIDATOR)),
            feed_account: hex_encode(&FEED_ACCOUNT),
            gas_limit: 200_000,
            cadence_ms: 1000,
            max_pending_submissions: 8,
            max_committed_reads_in_flight: 6,
            pending_submission_block_limit: PENDING_SUBMISSION_BLOCK_LIMIT,
            retry_backoff_ms: 200,
            retry_max_attempts: 3,
            chainflow: ChainflowConfig {
                base_url: "https://feed.example".to_owned(),
                api_key_env: "PRICE_FEED_REST_API_KEY".to_owned(),
                timeout_ms: 800,
                max_quote_age_ms: 10_000,
            },
            markets: SYMBOLS
                .iter()
                .zip(0u64..)
                .map(|(symbol, market_id)| MarketConfig {
                    market_id,
                    symbol: (*symbol).to_owned(),
                })
                .collect(),
        }
    }

    fn sidecar(journal: Journal) -> Sidecar {
        Sidecar::new(Zeroizing::new([1; 32]), FEED_ACCOUNT, VALIDATOR, journal)
    }

    fn ticker(config: &Config, symbol: &str) -> Result<Ticker, FetchError> {
        let body = TICKER_BTC.replace("PERP_BTC_USDC", &format!("PERP_{symbol}_USDC"));
        config.chainflow.parse_ticker(&body, symbol, NOW)
    }

    #[test]
    fn submission_advances_sequence() -> Result<(), String> {
        let config = config();
        let mut sidecar = sidecar(Journal::default());
        let account = parse_account(ACCOUNT_BODY, FEEDER)?;
        assert_eq!(
            account,
            Account {
                number: 9,
                sequence: 3,
                height: 811
            }
        );
        let observations = sidecar
            .collect(
                &[(&config.markets[0], ticker(&config, "BTC"))],
                &mut Metrics::default(),
            )
            .ok_or("no observation")?;
        let submission = sidecar.next_submission(&config, account, observations.clone());
        assert_eq!(submission.sequence, 3);
        assert_eq!(submission.account_number, 9);
        assert_eq!(submission.chain_id, "test-1");
        assert_eq!(submission.gas_limit, 200_000);
        assert!(!encode_tx(&sidecar.secret, &submission)?.is_empty());
        let outcome = parse_broadcast(ACCEPTED_BODY);
        assert_eq!(
            outcome,
            Outcome::Submitted {
                hash: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08".to_owned()
            }
        );
        sidecar.record_broadcast(&config, &submission, &outcome);
        assert_eq!(
            sidecar
                .next_submission(&config, account, observations)
                .sequence,
            4
        );
        assert_eq!(
            sidecar.journal.markets.get("BTC"),
            Some(&MarketRecord {
                sequence: 1,
                price: "65000500000000000000000".to_owned(),
                observed_at: 1_700_000_000_000,
                activity_id: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
                    .to_owned(),
            })
        );
        assert!(parse_account(ACCOUNT_BODY, "pax1other").is_err());
        Ok(())
    }

    #[test]
    fn retry_policy() {
        let mut plan = RetryPlan::new(200, 3);
        let mut attempts = Vec::new();
        let mut feed = [
            Outcome::SequenceMismatch("account sequence mismatch, expected 4, got 3".to_owned()),
            Outcome::Submitted {
                hash: String::new(),
            },
        ]
        .into_iter();
        let mut last = None;
        while let Some(attempt) = plan.next(last.as_ref()) {
            attempts.push(attempt);
            last = feed.next();
        }
        assert_eq!(
            attempts,
            vec![
                Attempt {
                    delay_ms: 0,
                    reread: false
                },
                Attempt {
                    delay_ms: 0,
                    reread: true
                }
            ]
        );

        let mut plan = RetryPlan::new(200, 3);
        let mut attempts = Vec::new();
        let failure = Outcome::Transport("connection refused".to_owned());
        let mut last = None;
        while let Some(attempt) = plan.next(last.as_ref()) {
            attempts.push(attempt);
            last = Some(failure.clone());
        }
        assert_eq!(
            attempts.iter().map(|a| a.delay_ms).collect::<Vec<_>>(),
            vec![0, 200, 400]
        );
        assert!(attempts.iter().all(|a| !a.reread));

        let mut plan = RetryPlan::new(200, 3);
        assert!(plan.next(None).is_some());
        assert_eq!(
            plan.next(Some(&parse_broadcast(MISMATCH_BODY)))
                .map(|a| a.reread),
            Some(true)
        );
        assert_eq!(plan.next(Some(&parse_broadcast(MISMATCH_BODY))), None);

        for body in [RATE_LIMITED_BODY, NOT_VALIDATOR_BODY, ACCEPTED_BODY] {
            let mut plan = RetryPlan::new(200, 3);
            assert!(plan.next(None).is_some());
            assert_eq!(plan.next(Some(&parse_broadcast(body))), None);
        }
        assert_eq!(parse_broadcast(RATE_LIMITED_BODY), Outcome::RateLimited);
        assert_eq!(
            parse_broadcast(
                r#"{"jsonrpc":"2.0","id":1,"result":{"code":10,"log":"feeder is not a registered feed account","codespace":"pricefeed","hash":""}}"#
            ),
            Outcome::UnregisteredFeeder
        );
        assert_eq!(
            parse_broadcast(MISMATCH_BODY),
            Outcome::SequenceMismatch(
                "account sequence mismatch, expected 4, got 3: incorrect account sequence"
                    .to_owned()
            )
        );
        assert_eq!(
            parse_broadcast(
                r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"Internal error","data":"tx already exists in cache"}}"#
            )
            .label(),
            "refused"
        );
        assert_eq!(
            parse_broadcast("<html>bad gateway</html>").label(),
            "transport"
        );
    }

    #[test]
    fn start_checks_registration_and_sequence() -> Result<(), String> {
        let config = config();
        assert_eq!(
            hex_encode(&validator_by_feed_account_call(&FEED_ACCOUNT)),
            format!("007eb855{}{}", "00".repeat(12), hex_encode(&FEED_ACCOUNT))
        );
        assert_eq!(
            observation_request(0, &cosmos_tx::validator_operator(&VALIDATOR)),
            [
                vec![0x12, 0x31],
                cosmos_tx::validator_operator(&VALIDATOR).into_bytes()
            ]
            .concat()
        );
        let mut journal = Journal::default();
        journal.markets.insert(
            "BTC".to_owned(),
            MarketRecord {
                sequence: 4,
                ..MarketRecord::default()
            },
        );
        assert_eq!(journal.next_observation_sequence("BTC"), 5);
        let answer = json!({"result":{"response":{"height":"811","value":STANDARD.encode([0x08, 9, 0x12, 1, b'1', 0x1a, 1, b'1', 0x20, 1, 0x28, 1])}}}).to_string();
        let sequence = parse_observation(&answer, 811)?;
        assert_eq!(sequence, 9);
        journal
            .markets
            .get_mut("BTC")
            .ok_or("missing BTC record")?
            .sequence = sequence;
        assert_eq!(
            parse_observation(
                &json!({"result":{"response":{"height":"811","value":""}}}).to_string(),
                811
            )?,
            0
        );
        assert!(!journal.markets.contains_key("ETH"));
        let mut sidecar = sidecar(journal);
        let observations = sidecar
            .collect(
                &[
                    (&config.markets[0], ticker(&config, "BTC")),
                    (&config.markets[1], ticker(&config, "ETH")),
                ],
                &mut Metrics::default(),
            )
            .ok_or("no observation")?;
        assert_eq!(
            observations
                .iter()
                .map(|o| (o.market_id, o.sequence))
                .collect::<Vec<_>>(),
            vec![(0, 10), (1, 1)]
        );
        assert!(parse_observation(
            &json!({"result":{"response":{"height":"811","value":STANDARD.encode([0x08])}}})
                .to_string(),
            811
        )
        .is_err());

        let registered = format!("0x{}{}", "00".repeat(12), "22".repeat(20));
        assert_eq!(
            check_registration(&registered, &VALIDATOR, &FEED_ACCOUNT),
            Ok(())
        );
        let zero = format!("0x{}", "00".repeat(32));
        assert_eq!(
            check_registration(&zero, &VALIDATOR, &FEED_ACCOUNT),
            Err(format!(
                "feed account 0x{} is not registered to validator 0x{}: getValidatorByFeedAccount answered 0x{}",
                hex_encode(&FEED_ACCOUNT),
                "22".repeat(20),
                "00".repeat(20)
            ))
        );
        Ok(())
    }

    #[test]
    fn round_skips_failed_markets() -> Result<(), String> {
        let config = config();
        let mut sidecar = sidecar(Journal::default());
        let results: Vec<_> = config
            .markets
            .iter()
            .map(|market| {
                let status = if market.symbol == "TSLA" || market.symbol == "XAU" {
                    503
                } else {
                    200
                };
                (
                    market,
                    status_error(status).and_then(|()| ticker(&config, &market.symbol)),
                )
            })
            .collect();
        let mut metrics = Metrics::default();
        let observations = sidecar
            .collect(&results, &mut metrics)
            .ok_or("no observation")?;
        assert_eq!(observations.len(), 16);
        assert!(observations
            .iter()
            .all(|o| o.market_id != 5 && o.market_id != 8));
        let account = parse_account(ACCOUNT_BODY, FEEDER)?;
        let submission = sidecar.next_submission(&config, account, observations);
        assert_eq!(submission.observations.len(), 16);
        assert!(!encode_tx(&sidecar.secret, &submission)?.is_empty());
        let text = metrics.metrics_text(NOW);
        assert!(
            text.contains("price_sidecar_fetch_errors_total{market=\"TSLA\",kind=\"stale\"} 1\n")
        );
        assert!(
            text.contains("price_sidecar_fetch_errors_total{market=\"XAU\",kind=\"stale\"} 1\n")
        );
        assert_eq!(text.matches("price_sidecar_fetch_errors_total{").count(), 2);
        assert!(text.contains("price_sidecar_market_age_ms{market=\"BTC\"} 500\n"));
        Ok(())
    }

    #[test]
    fn round_without_tickers_sends_nothing() {
        let config = config();
        let mut sidecar = sidecar(Journal::default());
        let results: Vec<_> = config
            .markets
            .iter()
            .map(|market| {
                (
                    market,
                    status_error(429).and_then(|()| ticker(&config, &market.symbol)),
                )
            })
            .collect();
        let mut metrics = Metrics::default();
        assert_eq!(sidecar.collect(&results, &mut metrics), None);
        assert!(sidecar.journal.markets.is_empty());
        let text = metrics.metrics_text(NOW);
        let rate_limited: u64 = text
            .lines()
            .filter(|line| line.contains("kind=\"rate_limited\""))
            .filter_map(|line| line.rsplit(' ').next()?.parse::<u64>().ok())
            .sum();
        assert_eq!(rate_limited, 18);
    }

    #[test]
    fn refused_validator_turns_not_ready() -> Result<(), String> {
        let config = config();
        let mut metrics = Metrics::default();
        metrics.submission(&parse_broadcast(ACCEPTED_BODY), 812, 1_700_000_000_000);
        assert!(!metrics.is_ready(1_700_000_000_100, config.cadence_ms));
        metrics.confirmed(812, 1_700_000_000_000);
        assert!(metrics.is_ready(1_700_000_000_100, config.cadence_ms));
        let outcome = parse_broadcast(NOT_VALIDATOR_BODY);
        assert_eq!(outcome, Outcome::NotValidator);
        let mut plan = RetryPlan::new(200, 3);
        assert!(plan.next(None).is_some());
        assert_eq!(plan.next(Some(&outcome)), None);
        metrics.submission(&outcome, 813, 1_700_000_000_200);
        assert!(!metrics.is_ready(1_700_000_000_300, config.cadence_ms));
        assert!(crate::health::respond(
            b"GET /readyz HTTP/1.1\r\n\r\n",
            &metrics,
            1_700_000_000_300,
            config.cadence_ms
        )
        .starts_with("HTTP/1.1 503 Service Unavailable\r\n"));

        let mut sidecar = sidecar(Journal::default());
        let results: Vec<_> = config
            .markets
            .iter()
            .map(|market| (market, ticker(&config, &market.symbol)))
            .collect();
        let observations = sidecar
            .collect(&results, &mut metrics)
            .ok_or("no observation")?;
        assert_eq!(observations.len(), 18);
        Ok(())
    }

    type Blank = fn(&mut Config);

    #[test]
    fn config_names_each_empty_field() -> Result<(), String> {
        let config = config();
        assert_eq!(config.validate(), Ok(()));
        let blanks: [(&str, Blank); 5] = [
            ("chain_id", |c| c.chain_id.clear()),
            ("validator", |c| c.validator.clear()),
            ("feed_account", |c| c.feed_account.clear()),
            ("chainflow.base_url", |c| c.chainflow.base_url.clear()),
            ("chainflow.api_key_env", |c| c.chainflow.api_key_env.clear()),
        ];
        for (field, blank) in blanks {
            let mut config = config.clone();
            blank(&mut config);
            assert_eq!(
                config.validate(),
                Err(format!("config field {field} is empty"))
            );
        }
        let mut zero = config.clone();
        zero.gas_limit = 0;
        assert_eq!(
            zero.validate(),
            Err("config field gas_limit is zero".to_owned())
        );
        let mut zero_pending = config.clone();
        zero_pending.max_pending_submissions = 0;
        assert_eq!(
            zero_pending.validate(),
            Err("config field max_pending_submissions is zero".to_owned())
        );
        let mut zero_limit = config.clone();
        zero_limit.pending_submission_block_limit = 0;
        assert_eq!(
            zero_limit.validate(),
            Err("config field pending_submission_block_limit is zero".to_owned())
        );
        let mut zero_address = config.clone();
        zero_address.validator = "00".repeat(20);
        assert_eq!(
            zero_address.validate(),
            Err("config field validator must be a non-zero 20-byte hex address".to_owned())
        );
        let mut repeated = config.clone();
        repeated.markets[1].market_id = 0;
        assert_eq!(
            repeated.validate(),
            Err("config field markets[1] repeats a market id or symbol".to_owned())
        );
        let parsed: Config = serde_json::from_str(
            r#"{"chain_id":"test-1","validator":"2222222222222222222222222222222222222222","feed_account":"79b000887626b294a914501a4cd226b58b235983","gas_limit":200000,"retry_backoff_ms":200,"retry_max_attempts":3,"chainflow":{"base_url":"http://127.0.0.1:1","api_key_env":"PRICE_FEED_REST_API_KEY","timeout_ms":800,"max_quote_age_ms":10000},"markets":[{"market_id":0,"symbol":"BTC"}]}"#,
        )
        .map_err(|e| e.to_string())?;
        assert_eq!(parsed.cadence_ms, 1000);
        assert_eq!(parsed.max_pending_submissions, 1);
        assert_eq!(
            parsed.pending_submission_block_limit,
            PENDING_SUBMISSION_BLOCK_LIMIT
        );
        assert_eq!(parsed.feed_account()?, FEED_ACCOUNT);
        Ok(())
    }
}
