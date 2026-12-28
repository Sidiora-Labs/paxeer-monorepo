use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha3::{Digest as _, Keccak256};

use crate::payment::{GatewayRpc, RpcAnswer};
use crate::program::ProgramRequest;

/// The xweb precompile every request is made through and every fulfil is
/// posted to.
pub const XWEB_PRECOMPILE: [u8; 20] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10, 0x19,
];

/// The event the precompile emits for every request.
pub const REQUESTED_EVENT: &str = "XWebRequested(uint64,address,uint8,bytes,uint64,uint256,uint64)";

/// The event emitted for a committed program request.
pub const PROGRAM_REQUESTED_EVENT: &str = "XWebProgramRequested(bytes32,uint64,uint8,bytes,uint64)";

pub const GET_KERNEL_NETWORK_ID_SIGNATURE: &str = "getKernelNetworkId()";

/// The most blocks one `eth_getLogs` query spans.
pub const MAX_BLOCK_RANGE: u64 = 1_000;

/// The largest request payload the watcher accepts from a log.
pub const MAX_PAYLOAD_BYTES: usize = 65_536;

const CURSOR_FILE: &str = "cursor";

const PENDING_FILE: &str = "pending.json";

/// The attempts a retryable request gets before it is durably refused.
pub const MAX_ATTEMPTS: u32 = 8;

/// keccak256 of `bytes`.
#[must_use]
pub fn keccak(bytes: &[u8]) -> [u8; 32] {
    Keccak256::digest(bytes).into()
}

/// The first topic of every `XWebRequested` log.
#[must_use]
pub fn requested_topic() -> [u8; 32] {
    keccak(REQUESTED_EVENT.as_bytes())
}

#[must_use]
pub fn program_requested_topic() -> [u8; 32] {
    keccak(PROGRAM_REQUESTED_EVENT.as_bytes())
}

/// `0x` followed by lower-case hexadecimal.
#[must_use]
pub fn hex0x(bytes: &[u8]) -> String {
    format!("0x{}", crate::payment::hex(bytes))
}

/// Decodes `0x`-prefixed hexadecimal of either case.
#[must_use]
pub fn unhex0x(text: &str) -> Option<Vec<u8>> {
    let digits = text.strip_prefix("0x")?;
    crate::payment::unhex(&digits.to_ascii_lowercase())
}

/// A JSON-RPC quantity: `0x` and hexadecimal digits with no leading zero.
#[must_use]
pub fn quantity(value: u128) -> String {
    format!("0x{value:x}")
}

/// Decodes a JSON-RPC quantity, refusing leading zeros and overflow.
#[must_use]
pub fn parse_quantity(text: &str) -> Option<u128> {
    let digits = text.strip_prefix("0x")?;
    if digits.is_empty()
        || digits.len() > 32
        || (digits.len() > 1 && digits.starts_with('0'))
        || !digits.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return None;
    }
    u128::from_str_radix(digits, 16).ok()
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EvmError {
    /// The endpoint is not an http or https URL with a host.
    Endpoint,
    /// No well-formed answer arrived.
    Unavailable,
    /// The node answered with a JSON-RPC error.
    Rejected { code: i64, message: String },
    /// The answer does not have the shape the method defines.
    Malformed,
    /// A log is not an `XWebRequested` log of the precompile.
    ForeignLog,
    /// The watcher's cursor could not be read or written.
    Cursor,
    /// The pending-work journal could not be written.
    Journal,
}

impl std::fmt::Display for EvmError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Endpoint => f.write_str("evm endpoint refused"),
            Self::Unavailable => f.write_str("evm endpoint unavailable"),
            Self::Rejected { code, message } => {
                write!(f, "evm endpoint rejected the call with {code}: {message}")
            }
            Self::Malformed => f.write_str("evm answer malformed"),
            Self::ForeignLog => f.write_str("log is not an xweb request"),
            Self::Cursor => f.write_str("watch cursor unreadable or unwritable"),
            Self::Journal => f.write_str("watch pending-work journal not written"),
        }
    }
}

impl std::error::Error for EvmError {}

// -32000 also covers range limits and unrelated execution errors. Only a
// pruning diagnostic authorizes skipping blocks. Some nodes omit the height.
enum Pruning {
    Height(u64),
    Unknown,
}

fn pruning(error: &EvmError, probe: Option<u64>) -> Option<Pruning> {
    let EvmError::Rejected {
        code: -32_000,
        message,
    } = error
    else {
        return None;
    };
    if let Some(block) = message.strip_prefix("requested height ") {
        let (requested, suffix) = block.split_once(" has been pruned")?;
        let requested = requested.parse::<u64>().ok()?;
        if probe.is_some_and(|height| height != requested) {
            return None;
        }
        if suffix.is_empty() {
            return Some(Pruning::Unknown);
        }
        let height = suffix.strip_prefix("; earliest available is ")?;
        return Some(height.parse().map_or(Pruning::Unknown, Pruning::Height));
    }
    // Range errors can trigger discovery but cannot prove a specific block is gone.
    if probe.is_some() {
        return None;
    }
    if message == "historical range unavailable" {
        return Some(Pruning::Unknown);
    }
    let (_, height) = message
        .split_once(" is before earliest available block ")
        .or_else(|| message.split_once(" includes pruned blocks, earliest available block is "))?;
    Some(height.parse().map_or(Pruning::Unknown, Pruning::Height))
}

/// A JSON-RPC client for the configured EVM endpoint, over the same
/// std-library transport the gateway client uses.
#[derive(Clone, Debug)]
pub struct EvmRpc {
    rpc: GatewayRpc,
}

impl EvmRpc {
    /// # Errors
    /// Refuses an endpoint that is not an http or https URL with a host.
    pub fn new(endpoint: &str) -> Result<Self, EvmError> {
        GatewayRpc::new(endpoint)
            .map(|rpc| Self { rpc })
            .map_err(|_| EvmError::Endpoint)
    }

    /// Calls one method and returns its result.
    ///
    /// # Errors
    /// Returns an unavailable endpoint and a JSON-RPC error by its code.
    pub fn call(&self, method: &str, params: &Value) -> Result<Value, EvmError> {
        match self.rpc.call(method, params) {
            Some(RpcAnswer::Result(value)) => Ok(value),
            Some(RpcAnswer::Error { code, message, .. }) => {
                Err(EvmError::Rejected { code, message })
            }
            None => Err(EvmError::Unavailable),
        }
    }

    /// Calls a method whose result is one quantity.
    ///
    /// # Errors
    /// Returns the call's error and a result that is not a quantity.
    pub fn quantity(&self, method: &str, params: &Value) -> Result<u128, EvmError> {
        self.call(method, params)?
            .as_str()
            .and_then(parse_quantity)
            .ok_or(EvmError::Malformed)
    }

    /// The latest block number.
    ///
    /// # Errors
    /// Returns the call's error and a number beyond 64 bits.
    pub fn block_number(&self) -> Result<u64, EvmError> {
        u64::try_from(self.quantity("eth_blockNumber", &json!([]))?)
            .map_err(|_| EvmError::Malformed)
    }

    /// `eth_call` of `data` on `to` at the latest block.
    ///
    /// # Errors
    /// Returns the call's error and a result that is not hexadecimal bytes.
    pub fn eth_call(&self, to: [u8; 20], data: &[u8]) -> Result<Vec<u8>, EvmError> {
        let result = self.call(
            "eth_call",
            &json!([{ "to": hex0x(&to), "data": hex0x(data) }, "latest"]),
        )?;
        result.as_str().and_then(unhex0x).ok_or(EvmError::Malformed)
    }
}

/// # Errors
/// Returns an error when chain state or watcher persistence cannot be validated.
pub fn kernel_network_id(rpc: &EvmRpc) -> Result<u32, EvmError> {
    let word = rpc.eth_call(
        XWEB_PRECOMPILE,
        &keccak(GET_KERNEL_NETWORK_ID_SIGNATURE.as_bytes())[..4],
    )?;
    let word: [u8; 32] = word.try_into().map_err(|_| EvmError::Malformed)?;
    if word[..28].iter().any(|byte| *byte != 0) {
        return Err(EvmError::Malformed);
    }
    let mut network = [0; 4];
    network.copy_from_slice(&word[28..]);
    Ok(u32::from_be_bytes(network))
}

/// Where a journalled request stands against the chain at the watcher's
/// confirmation depth.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Canonical {
    /// Its block is not yet past the confirmation depth.
    NotFinal,
    /// Its exact log is still in its block past the confirmation depth.
    Present,
    /// Its block is past the confirmation depth and no longer holds the log.
    Absent,
}

/// One `XWebRequested` log, decoded.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct WebRequest {
    pub request_id: u64,
    pub requester: [u8; 20],
    pub kind: u8,
    pub payload: Vec<u8>,
    pub callback_gas: u64,
    pub paid: [u8; 32],
    pub timeout_height: u64,
    pub block_number: u64,
}

fn word_u64(word: &[u8]) -> Option<u64> {
    let word: &[u8; 32] = word.try_into().ok()?;
    if word[..24].iter().any(|byte| *byte != 0) {
        return None;
    }
    let mut low = [0; 8];
    low.copy_from_slice(&word[24..]);
    Some(u64::from_be_bytes(low))
}

fn topic(value: &Value) -> Option<[u8; 32]> {
    unhex0x(value.as_str()?)?.try_into().ok()
}

/// Decodes one `XWebRequested` log of the precompile. The data is the ABI
/// encoding of `(uint8 kind, bytes payload, uint64 callbackGas, uint256
/// paid, uint64 timeoutHeight)` with nothing before, between or after.
///
/// # Errors
/// Refuses a log of another address or event, a removed log and any field
/// that does not decode exactly.
pub fn decode_requested(log: &Value) -> Result<WebRequest, EvmError> {
    let malformed = || EvmError::Malformed;
    let address = log
        .get("address")
        .and_then(Value::as_str)
        .and_then(unhex0x)
        .ok_or_else(malformed)?;
    let topics = log
        .get("topics")
        .and_then(Value::as_array)
        .ok_or_else(malformed)?;
    if address != XWEB_PRECOMPILE
        || topics.first().and_then(topic) != Some(requested_topic())
        || log.get("removed").and_then(Value::as_bool) == Some(true)
    {
        return Err(EvmError::ForeignLog);
    }
    let [_, id_topic, requester_topic] = topics.as_slice() else {
        return Err(malformed());
    };
    let request_id = topic(id_topic)
        .and_then(|word| word_u64(&word))
        .ok_or_else(malformed)?;
    let requester_word = topic(requester_topic).ok_or_else(malformed)?;
    if requester_word[..12].iter().any(|byte| *byte != 0) {
        return Err(malformed());
    }
    let mut requester = [0; 20];
    requester.copy_from_slice(&requester_word[12..]);
    let block_number = log
        .get("blockNumber")
        .and_then(Value::as_str)
        .and_then(parse_quantity)
        .and_then(|number| u64::try_from(number).ok())
        .ok_or_else(malformed)?;
    let data = log
        .get("data")
        .and_then(Value::as_str)
        .and_then(unhex0x)
        .ok_or_else(malformed)?;
    if data.len() < 6 * 32 || !data.len().is_multiple_of(32) {
        return Err(malformed());
    }
    let word = |index: usize| &data[index * 32..(index + 1) * 32];
    let kind = word_u64(word(0))
        .and_then(|kind| u8::try_from(kind).ok())
        .ok_or_else(malformed)?;
    if word_u64(word(1)) != Some(5 * 32) {
        return Err(malformed());
    }
    let callback_gas = word_u64(word(2)).ok_or_else(malformed)?;
    let paid: [u8; 32] = word(3).try_into().map_err(|_| malformed())?;
    let timeout_height = word_u64(word(4)).ok_or_else(malformed)?;
    let length = word_u64(word(5))
        .and_then(|length| usize::try_from(length).ok())
        .filter(|length| *length <= MAX_PAYLOAD_BYTES)
        .ok_or_else(malformed)?;
    let padded = length.div_ceil(32) * 32;
    if data.len() != 6 * 32 + padded {
        return Err(malformed());
    }
    let tail = &data[6 * 32..];
    if tail[length..].iter().any(|byte| *byte != 0) {
        return Err(malformed());
    }
    Ok(WebRequest {
        request_id,
        requester,
        kind,
        payload: tail[..length].to_vec(),
        callback_gas,
        paid,
        timeout_height,
        block_number,
    })
}

/// Decodes a program request with indexed program and request ids, followed
/// by the canonical ABI encoding of `(uint8 kind, bytes payload, uint64 sequence)`.
/// The watcher journals the log's block number and source beside the request,
/// since those fields are not part of `ProgramRequest`.
///
/// # Errors
/// Refuses foreign or removed logs, invalid fetch/search kinds, oversized
/// or empty payloads, and any field that does not decode exactly.
pub fn decode_program_requested(log: &Value) -> Result<ProgramRequest, EvmError> {
    let address = log
        .get("address")
        .and_then(Value::as_str)
        .and_then(unhex0x)
        .ok_or(EvmError::Malformed)?;
    let topics = log
        .get("topics")
        .and_then(Value::as_array)
        .ok_or(EvmError::Malformed)?;
    if address != XWEB_PRECOMPILE
        || topics.first().and_then(topic) != Some(program_requested_topic())
        || log.get("removed").and_then(Value::as_bool) == Some(true)
    {
        return Err(EvmError::ForeignLog);
    }
    let [_, program_topic, id_topic] = topics.as_slice() else {
        return Err(EvmError::Malformed);
    };
    let program_id = topic(program_topic).ok_or(EvmError::Malformed)?;
    let request_id = topic(id_topic)
        .and_then(|word| word_u64(&word))
        .ok_or(EvmError::Malformed)?;
    log_block_number(log)?;
    let data = log
        .get("data")
        .and_then(Value::as_str)
        .and_then(unhex0x)
        .ok_or(EvmError::Malformed)?;
    if data.len() < 4 * 32 || !data.len().is_multiple_of(32) {
        return Err(EvmError::Malformed);
    }
    let kind = word_u64(&data[..32])
        .and_then(|kind| u8::try_from(kind).ok())
        .filter(|kind| matches!(kind, 1 | 2))
        .ok_or(EvmError::Malformed)?;
    if word_u64(&data[32..64]) != Some(3 * 32) {
        return Err(EvmError::Malformed);
    }
    let sequence = word_u64(&data[64..96]).ok_or(EvmError::Malformed)?;
    let length = word_u64(&data[96..128])
        .and_then(|length| usize::try_from(length).ok())
        .filter(|length| *length > 0 && *length <= MAX_PAYLOAD_BYTES)
        .ok_or(EvmError::Malformed)?;
    if data.len() != 4 * 32 + length.div_ceil(32) * 32 {
        return Err(EvmError::Malformed);
    }
    let tail = &data[128..];
    if tail[length..].iter().any(|byte| *byte != 0) {
        return Err(EvmError::Malformed);
    }
    Ok(ProgramRequest {
        program_id,
        request_id,
        kind,
        payload: tail[..length].to_vec(),
        sequence,
    })
}

fn log_block_number(log: &Value) -> Result<u64, EvmError> {
    log.get("blockNumber")
        .and_then(Value::as_str)
        .and_then(parse_quantity)
        .and_then(|number| u64::try_from(number).ok())
        .ok_or(EvmError::Malformed)
}

#[derive(Serialize, Deserialize)]
#[serde(remote = "ProgramRequest")]
struct ProgramRequestData {
    program_id: [u8; 32],
    request_id: u64,
    kind: u8,
    payload: Vec<u8>,
    sequence: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingProgram {
    #[serde(with = "ProgramRequestData")]
    request: ProgramRequest,
    block_number: u64,
    source: SourceIdentity,
}

/// A watcher still discovers both topics, but retains only work assigned to
/// its durable completion owner. Both is the standalone dispatcher default.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WatchOwnership {
    Both,
    Ordinary,
    Program,
}

/// Follows web and program request logs of the precompile to the configured
/// confirmation depth. The next block to read is kept in a cursor file under
/// the state directory, so a restart resumes where the last poll stopped.
pub struct RequestWatcher {
    rpc: EvmRpc,
    confirmations: u64,
    cursor_path: PathBuf,
    next_block: Option<u64>,
    skipped_blocks: u64,
    last_head: u64,
    pending_path: PathBuf,
    pending: BTreeMap<u64, Pending>,
    program_pending: BTreeMap<([u8; 32], u64), PendingProgram>,
    chain_id: Option<u64>,
    lock: Option<std::fs::File>,
    ownership: WatchOwnership,
}

/// A confirmed request the watcher committed to before moving its cursor.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Pending {
    pub request: WebRequest,
    /// Failed retryable attempts so far.
    pub attempts: u32,
    /// The durable terminal refusal, once there is one.
    pub refused: Option<String>,
    #[serde(default)]
    pub source: Option<SourceIdentity>,
    #[serde(default)]
    pub stage: WorkStage,
    #[serde(default)]
    pub next_retry_block: u64,
    #[serde(default)]
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceIdentity {
    pub chain_id: u64,
    pub block_hash: [u8; 32],
    pub transaction_hash: [u8; 32],
    pub log_index: u64,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkStage {
    #[default]
    Queued,
    Attesting,
    Attested,
    Quorum,
    Signed,
    Retry,
    Refused,
    Reorged,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    version: u32,
    next_block: Option<u64>,
    chain_id: Option<u64>,
    entries: Vec<Pending>,
    #[serde(default)]
    program_entries: Vec<PendingProgram>,
}

pub(crate) fn source_identity(log: &Value, chain_id: u64) -> Result<SourceIdentity, EvmError> {
    let hash = |field: &str| -> Result<[u8; 32], EvmError> {
        log.get(field)
            .and_then(Value::as_str)
            .and_then(unhex0x)
            .and_then(|bytes| bytes.try_into().ok())
            .filter(|hash| *hash != [0; 32])
            .ok_or(EvmError::Malformed)
    };
    Ok(SourceIdentity {
        chain_id,
        block_hash: hash("blockHash")?,
        transaction_hash: hash("transactionHash")?,
        log_index: log
            .get("logIndex")
            .and_then(Value::as_str)
            .and_then(parse_quantity)
            .and_then(|value| u64::try_from(value).ok())
            .ok_or(EvmError::Malformed)?,
    })
}

impl RequestWatcher {
    /// Opens the watcher from atomic progress, migrating the legacy cursor
    /// and pending journal. A cursor without work state resumes the scan at
    /// the cursor.
    ///
    /// # Errors
    /// Returns the error creating the directory and a cursor file that does
    /// not hold one block number.
    pub fn open(
        rpc: EvmRpc,
        confirmations: u32,
        state_dir: &Path,
        start: Option<u64>,
    ) -> io::Result<Self> {
        std::fs::create_dir_all(state_dir)?;
        let cursor_path = state_dir.join(CURSOR_FILE);
        let stored = match std::fs::read_to_string(&cursor_path) {
            Ok(text) => Some(text.trim().parse::<u64>().map_err(|_| {
                io::Error::new(io::ErrorKind::InvalidData, "watch cursor malformed")
            })?),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        let pending_path = state_dir.join(PENDING_FILE);
        let mut next_block = stored.or(start);
        let mut chain_id = None;
        let mut program_pending = BTreeMap::new();
        let pending = match std::fs::read(&pending_path) {
            Ok(bytes) => {
                let entries = if let Ok(progress) = serde_json::from_slice::<Progress>(&bytes) {
                    if progress.version != 1 {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            "watch journal version",
                        ));
                    }
                    next_block = progress.next_block;
                    chain_id = progress.chain_id;
                    for entry in progress.program_entries {
                        if entry.request.program_id == [0; 32]
                            || !matches!(entry.request.kind, 1 | 2)
                            || entry.request.payload.is_empty()
                            || entry.request.payload.len() > MAX_PAYLOAD_BYTES
                            || entry.source.block_hash == [0; 32]
                            || entry.source.transaction_hash == [0; 32]
                            || chain_id != Some(entry.source.chain_id)
                            || next_block.is_none_or(|next| entry.block_number >= next)
                        {
                            return Err(io::Error::new(
                                io::ErrorKind::InvalidData,
                                "watch program request malformed",
                            ));
                        }
                        let key = (entry.request.program_id, entry.request.request_id);
                        if program_pending.insert(key, entry).is_some() {
                            return Err(io::Error::new(
                                io::ErrorKind::InvalidData,
                                "duplicate watch program request",
                            ));
                        }
                    }
                    progress.entries
                } else {
                    serde_json::from_slice::<Vec<Pending>>(&bytes).map_err(|_| {
                        io::Error::new(io::ErrorKind::InvalidData, "watch journal malformed")
                    })?
                };
                let mut pending = BTreeMap::new();
                for entry in entries {
                    if pending.insert(entry.request.request_id, entry).is_some() {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            "duplicate watch request",
                        ));
                    }
                }
                pending
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
            Err(error) => return Err(error),
        };
        Ok(Self {
            rpc,
            confirmations: u64::from(confirmations),
            cursor_path,
            next_block,
            skipped_blocks: 0,
            last_head: 0,
            pending_path,
            pending,
            program_pending,
            chain_id,
            lock: None,
            ownership: WatchOwnership::Both,
        })
    }

    /// # Errors
    /// Returns an error when chain state or watcher persistence cannot be validated.
    pub fn with_chain_id(mut self, chain_id: u64) -> io::Result<Self> {
        if self.chain_id.is_some_and(|stored| stored != chain_id)
            || self.pending.values().any(|entry| {
                entry
                    .source
                    .as_ref()
                    .is_some_and(|source| source.chain_id != chain_id)
            })
            || self
                .program_pending
                .values()
                .any(|entry| entry.source.chain_id != chain_id)
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "watch journal chain mismatch",
            ));
        }
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(self.pending_path.with_extension("lock"))?;
        lock.try_lock()
            .map_err(|_| io::Error::other("watch journal already open"))?;
        self.lock = Some(lock);
        self.chain_id = Some(chain_id);
        Ok(self)
    }

    /// # Errors
    /// Returns an error when chain state or watcher persistence cannot be validated.
    pub fn with_ownership(mut self, ownership: WatchOwnership) -> io::Result<Self> {
        if self.lock.is_none() {
            return Err(io::Error::other(
                "watch ownership requires a chain-bound journal lock",
            ));
        }
        let mut pending = self.pending.clone();
        let mut programs = self.program_pending.clone();
        match ownership {
            WatchOwnership::Both => {}
            WatchOwnership::Ordinary => programs.clear(),
            WatchOwnership::Program => pending.clear(),
        }
        self.store_progress(&pending, &programs, self.next_block, self.chain_id)
            .map_err(io::Error::other)?;
        self.pending = pending;
        self.program_pending = programs;
        self.ownership = ownership;
        Ok(self)
    }

    #[must_use]
    pub const fn confirmations(&self) -> u64 {
        self.confirmations
    }

    #[must_use]
    pub fn eligible(&self, request_id: u64) -> bool {
        self.pending.get(&request_id).is_some_and(|entry| {
            entry.refused.is_none() && entry.next_retry_block <= self.last_head
        })
    }

    /// # Errors
    /// Returns an error when chain state or watcher persistence cannot be validated.
    pub fn transition(&mut self, request_id: u64, stage: WorkStage) -> Result<(), EvmError> {
        let mut pending = self.pending.clone();
        let entry = pending.get_mut(&request_id).ok_or(EvmError::Journal)?;
        if entry.refused.is_some() {
            return Err(EvmError::Journal);
        }
        entry.stage = stage;
        entry.last_error = None;
        entry.next_retry_block = 0;
        self.store_pending(&pending)?;
        self.pending = pending;
        Ok(())
    }

    /// # Errors
    /// Returns an error when chain state or watcher persistence cannot be validated.
    pub fn reorged(&mut self, request_id: u64) -> Result<(), EvmError> {
        self.fail(request_id, true, "canonical source removed")?;
        let mut pending = self.pending.clone();
        pending.get_mut(&request_id).ok_or(EvmError::Journal)?.stage = WorkStage::Reorged;
        self.store_pending(&pending)?;
        self.pending = pending;
        Ok(())
    }

    /// The next block the watcher reads, once it knows it.
    #[must_use]
    pub const fn next_block(&self) -> Option<u64> {
        self.next_block
    }

    /// The chain head the last poll saw.
    #[must_use]
    pub const fn last_head(&self) -> u64 {
        self.last_head
    }

    /// The cumulative number of blocks skipped because the endpoint no longer
    /// serves the watcher's stored range.
    #[must_use]
    pub const fn skipped_blocks(&self) -> u64 {
        self.skipped_blocks
    }

    /// Every request held in the journal, refused ones included, ascending.
    #[must_use]
    pub fn journal(&self) -> Vec<Pending> {
        self.pending.values().cloned().collect()
    }

    /// The journalled requests still to be worked, ascending.
    #[must_use]
    pub fn work(&self) -> Vec<WebRequest> {
        self.pending
            .values()
            .filter(|entry| entry.refused.is_none())
            .map(|entry| entry.request.clone())
            .collect()
    }

    /// The journalled program requests, ordered by program id and request id.
    #[must_use]
    pub fn program_work(&self) -> Vec<ProgramRequest> {
        self.program_pending
            .values()
            .map(|entry| entry.request.clone())
            .collect()
    }

    /// Durably drops only the request belonging to this program.
    ///
    /// # Errors
    /// Returns the error writing the journal.
    pub fn retire_program(
        &mut self,
        program_id: [u8; 32],
        request_id: u64,
    ) -> Result<(), EvmError> {
        let mut pending = self.program_pending.clone();
        if pending.remove(&(program_id, request_id)).is_some() {
            self.store_progress(&self.pending, &pending, self.next_block, self.chain_id)?;
            self.program_pending = pending;
        }
        Ok(())
    }

    /// Records a failed attempt. A terminal failure, or the last retryable
    /// one, becomes a durable refusal. Returns whether it is now refused.
    ///
    /// # Errors
    /// Returns the error writing the journal.
    pub fn fail(
        &mut self,
        request_id: u64,
        terminal: bool,
        reason: &str,
    ) -> Result<bool, EvmError> {
        let mut pending = self.pending.clone();
        let Some(entry) = pending.get_mut(&request_id) else {
            return Ok(false);
        };
        let signed = entry.stage == WorkStage::Signed;
        entry.attempts = entry.attempts.saturating_add(1);
        entry.last_error = Some(reason.to_owned());
        entry.stage = if signed {
            WorkStage::Signed
        } else {
            WorkStage::Retry
        };
        entry.next_retry_block = self
            .last_head
            .saturating_add(1_u64 << entry.attempts.min(8));
        if terminal || (!signed && entry.attempts >= MAX_ATTEMPTS) {
            entry.refused = Some(reason.to_owned());
            entry.stage = WorkStage::Refused;
        }
        let refused = entry.refused.is_some();
        self.store_pending(&pending)?;
        self.pending = pending;
        Ok(refused)
    }

    /// Drops a request whose on-chain state is closed.
    ///
    /// # Errors
    /// Returns the error writing the journal.
    pub fn retire(&mut self, request_id: u64) -> Result<(), EvmError> {
        let mut pending = self.pending.clone();
        if let Some(entry) = pending.remove(&request_id) {
            if entry.refused.is_some() {
                let bytes = serde_json::to_vec(&entry).map_err(|_| EvmError::Journal)?;
                let name = format!(
                    "retired-{request_id}-{}.json",
                    crate::payment::hex(&keccak(&bytes))
                );
                let path = self.pending_path.with_file_name(name);
                let temporary = path.with_extension("tmp");
                std::fs::write(&temporary, bytes)
                    .and_then(|()| std::fs::File::open(&temporary)?.sync_all())
                    .and_then(|()| std::fs::rename(&temporary, &path))
                    .and_then(|()| {
                        std::fs::File::open(
                            path.parent()
                                .ok_or_else(|| io::Error::other("journal parent"))?,
                        )?
                        .sync_all()
                    })
                    .map_err(|_| EvmError::Journal)?;
            }
            self.store_pending(&pending)?;
            self.pending = pending;
        }
        Ok(())
    }

    /// Re-reads the request's block at the current head and reports
    /// whether its exact log is still canonical past the confirmation depth.
    ///
    /// # Errors
    /// Returns the endpoint's error and a malformed or foreign log.
    pub fn canonical(&mut self, request: &WebRequest) -> Result<Canonical, EvmError> {
        let head = self.rpc.block_number()?;
        self.last_head = head;
        if head < request.block_number.saturating_add(self.confirmations) {
            return Ok(Canonical::NotFinal);
        }
        let logs = self.rpc.call(
            "eth_getLogs",
            &json!([{
                "address": hex0x(&XWEB_PRECOMPILE),
                "fromBlock": quantity(u128::from(request.block_number)),
                "toBlock": quantity(u128::from(request.block_number)),
                "topics": [[hex0x(&requested_topic()), hex0x(&program_requested_topic())]],
            }]),
        )?;
        for log in logs.as_array().ok_or(EvmError::Malformed)? {
            if log.pointer("/topics/0").and_then(topic) == Some(program_requested_topic()) {
                decode_program_requested(log)?;
                continue;
            }
            if decode_requested(log)? == *request {
                if let Some(chain_id) = self.chain_id {
                    if self.rpc.quantity("eth_chainId", &json!([]))? != u128::from(chain_id) {
                        return Err(EvmError::ForeignLog);
                    }
                    let source = source_identity(log, chain_id)?;
                    let mut pending = self.pending.clone();
                    let entry = pending
                        .get_mut(&request.request_id)
                        .ok_or(EvmError::Journal)?;
                    if entry.source.as_ref().is_some_and(|old| old != &source) {
                        return Ok(Canonical::Absent);
                    }
                    if entry.source.is_none() {
                        entry.source = Some(source);
                        self.store_pending(&pending)?;
                        self.pending = pending;
                    }
                }
                return Ok(Canonical::Present);
            }
        }
        Ok(Canonical::Absent)
    }

    fn store_pending(&self, pending: &BTreeMap<u64, Pending>) -> Result<(), EvmError> {
        self.store_progress(
            pending,
            &self.program_pending,
            self.next_block,
            self.chain_id,
        )
    }

    fn store_progress(
        &self,
        pending: &BTreeMap<u64, Pending>,
        program_pending: &BTreeMap<([u8; 32], u64), PendingProgram>,
        next_block: Option<u64>,
        chain_id: Option<u64>,
    ) -> Result<(), EvmError> {
        let progress = Progress {
            version: 1,
            next_block,
            chain_id,
            entries: pending.values().cloned().collect(),
            program_entries: program_pending.values().cloned().collect(),
        };
        let bytes = serde_json::to_vec(&progress).map_err(|_| EvmError::Journal)?;
        let temporary = self.pending_path.with_extension("tmp");
        std::fs::write(&temporary, bytes)
            .and_then(|()| std::fs::File::open(&temporary)?.sync_all())
            .and_then(|()| std::fs::rename(&temporary, &self.pending_path))
            .and_then(|()| {
                std::fs::File::open(self.pending_path.parent().ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidInput, "journal parent absent")
                })?)?
                .sync_all()
            })
            .map_err(|_| EvmError::Journal)
    }

    fn store_cursor(&self, next: u64) -> Result<(), EvmError> {
        let temporary = self.cursor_path.with_extension("tmp");
        std::fs::write(&temporary, next.to_string())
            .and_then(|()| std::fs::File::open(&temporary)?.sync_all())
            .and_then(|()| std::fs::rename(&temporary, &self.cursor_path))
            .and_then(|()| {
                std::fs::File::open(self.cursor_path.parent().ok_or_else(|| {
                    io::Error::new(io::ErrorKind::InvalidInput, "cursor parent absent")
                })?)?
                .sync_all()
            })
            .map_err(|_| EvmError::Cursor)
    }

    fn block_at(&self, tag: &str) -> Result<u64, EvmError> {
        let block = self.rpc.call("eth_getBlockByNumber", &json!([tag, false]))?;
        block
            .as_str()
            .or_else(|| block.get("number").and_then(Value::as_str))
            .and_then(parse_quantity)
            .and_then(|number| u64::try_from(number).ok())
            .ok_or(EvmError::Malformed)
    }

    // Only a positive pruning response can move the lower bound. A null
    // block, a different height or a transport failure proves nothing.
    fn served(&self, height: u64) -> Result<bool, EvmError> {
        match self.block_at(&quantity(u128::from(height))) {
            Ok(actual) if actual == height => Ok(true),
            Ok(_) => Err(EvmError::Malformed),
            Err(error) if pruning(&error, Some(height)).is_some() => Ok(false),
            Err(error) => {
                eprintln!("x-websearch pruning recovery stuck at block {height}, cursor held: {error}");
                Err(error)
            }
        }
    }

    // Hints only select probes. Prove adjacent pruned/served heights before
    // skipping anything, even when the node's earliest tag is itself pruned.
    fn first_served(&self, start: u64, safe: u64, reason: Pruning) -> Result<u64, EvmError> {
        const LOOKBACK: u64 = 4_096; // longer than the 3,600-block request timeout
        const MARGIN: u64 = 64; // about 12 seconds at five blocks per second
        let hint = match reason {
            Pruning::Height(n) => n,
            Pruning::Unknown => match self.block_at("earliest") {
                Ok(n) => n,
                Err(error) => {
                    eprintln!("x-websearch earliest block: {error}");
                    match pruning(&error, None) {
                        Some(Pruning::Height(n)) => n,
                        Some(Pruning::Unknown) => safe.saturating_sub(LOOKBACK),
                        None => return Err(error),
                    }
                }
            },
        };
        if start >= safe || self.served(start)? {
            return Err(EvmError::Unavailable);
        }
        let mut low = start;
        let mut high = safe;
        // A moving floor can overtake the hint. The margin is a probe,
        // never a cursor offset that could discard still available logs.
        for probe in [hint.saturating_sub(1), hint, hint.saturating_add(MARGIN)] {
            if low < probe && probe < high {
                if self.served(probe)? {
                    high = probe;
                } else {
                    low = probe;
                }
            }
        }
        if high == safe && !self.served(safe)? {
            return Err(EvmError::Unavailable);
        }
        while high - low > 1 {
            let mid = low + (high - low) / 2;
            if self.served(mid)? {
                high = mid;
            } else {
                low = mid;
            }
        }
        Ok(high)
    }

    fn logs(&self, from: u64, to: u64) -> Result<Value, EvmError> {
        self.rpc.call(
            "eth_getLogs",
            &json!([{
                "address": hex0x(&XWEB_PRECOMPILE),
                "fromBlock": quantity(u128::from(from)),
                "toBlock": quantity(u128::from(to)),
                "topics": [[hex0x(&requested_topic()), hex0x(&program_requested_topic())]],
            }]),
        )
    }

    fn confirmed_logs(&self, start: u64, safe: u64) -> Result<(u64, u64, Value), EvmError> {
        let mut from = start;
        // Allow one more search if pruning races the first retry.
        for _ in 0..2 {
            let to = safe.min(from.saturating_add(MAX_BLOCK_RANGE - 1));
            let error = match self.logs(from, to) {
                Ok(logs) => return Ok((from, to, logs)),
                Err(error) => error,
            };
            let Some(reason) = pruning(&error, None) else {
                return Err(error);
            };
            eprintln!("x-websearch pruned logs at {from}: {error}");
            from = self.first_served(from, safe, reason)?;
        }
        let to = safe.min(from.saturating_add(MAX_BLOCK_RANGE - 1));
        Ok((from, to, self.logs(from, to)?))
    }

    /// Reads the confirmed blocks after the cursor, at most
    /// [`MAX_BLOCK_RANGE`] of them, and returns their requests in log order.
    /// The cursor moves only after every log in the range decoded and every
    /// request in it is durably journalled.
    ///
    /// # Errors
    /// Returns the endpoint's error, a malformed or foreign log and a cursor
    /// that could not be written.
    pub fn poll(&mut self) -> Result<Vec<WebRequest>, EvmError> {
        let head = self.rpc.block_number()?;
        self.last_head = head;
        if let Some(chain_id) = self.chain_id {
            if self.rpc.quantity("eth_chainId", &json!([]))? != u128::from(chain_id) {
                return Err(EvmError::ForeignLog);
            }
        }
        let Some(safe) = head.checked_sub(self.confirmations) else {
            return Ok(Vec::new());
        };
        let start = *self.next_block.get_or_insert(safe);
        if start > safe {
            return Ok(Vec::new());
        }
        let (from, to, logs) = self.confirmed_logs(start, safe)?;
        let mut requests = Vec::new();
        let mut pending = self.pending.clone();
        let mut program_pending = self.program_pending.clone();
        let mut program_chain_id = self.chain_id;
        for log in logs.as_array().ok_or(EvmError::Malformed)? {
            let block_number = log_block_number(log)?;
            if block_number < from || block_number > to {
                return Err(EvmError::Malformed);
            }
            if log.pointer("/topics/0").and_then(topic) == Some(program_requested_topic()) {
                let request = decode_program_requested(log)?;
                let chain_id = if let Some(chain_id) = program_chain_id {
                    chain_id
                } else {
                    let chain_id = u64::try_from(self.rpc.quantity("eth_chainId", &json!([]))?)
                        .map_err(|_| EvmError::Malformed)?;
                    program_chain_id = Some(chain_id);
                    chain_id
                };
                let key = (request.program_id, request.request_id);
                let entry = PendingProgram {
                    request,
                    block_number,
                    source: source_identity(log, chain_id)?,
                };
                if self.ownership == WatchOwnership::Ordinary {
                    continue;
                }
                if let Some(existing) = program_pending.get(&key) {
                    if existing != &entry {
                        return Err(EvmError::Malformed);
                    }
                } else {
                    program_pending.insert(key, entry);
                }
                continue;
            }
            let request = decode_requested(log)?;
            let source = self
                .chain_id
                .map(|chain_id| source_identity(log, chain_id))
                .transpose()?;
            if self.ownership == WatchOwnership::Program {
                continue;
            }
            if let Some(existing) = pending.get(&request.request_id) {
                if existing.request != request
                    || (existing.source.is_some() && existing.source != source)
                {
                    return Err(EvmError::Malformed);
                }
            } else {
                pending.insert(
                    request.request_id,
                    Pending {
                        request: request.clone(),
                        attempts: 0,
                        refused: None,
                        source,
                        stage: WorkStage::Queued,
                        next_retry_block: 0,
                        last_error: None,
                    },
                );
            }
            requests.push(request);
        }
        let next = to.checked_add(1).ok_or(EvmError::Malformed)?;
        self.store_progress(&pending, &program_pending, Some(next), program_chain_id)?;
        self.pending = pending;
        self.program_pending = program_pending;
        self.chain_id = program_chain_id;
        self.next_block = Some(next);
        let skipped = from - start;
        if skipped > 0 {
            self.skipped_blocks = self.skipped_blocks.saturating_add(skipped);
            eprintln!(
                "x-websearch {:?} watch skipped {skipped} blocks [{start}, {from})",
                self.ownership
            );
        }
        self.store_cursor(next)?;
        Ok(requests)
    }
}
