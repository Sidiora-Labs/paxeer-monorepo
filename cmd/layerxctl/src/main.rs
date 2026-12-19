use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs::OpenOptions;
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
#[cfg(windows)]
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::process::ExitCode;

use layerx_client::sequencer::{
    ExecutedReceipt, SequencerEndpoint, SequencerError, SequencerReceipt, REVERT_CODE,
};
use layerx_proof::inclusion::SequencerAuthorization;
use layerx_proof::receipt::{ReceiptCheck, ReceiptKeys, VerificationFailure};
use layerx_types::result::{KnownResult, ResultCode, Retriability};
use sha2::{Digest, Sha256};

const MAX_INPUT_BYTES: usize = 1_048_576;
const MAX_CERTIFICATE_BYTES: usize = 65_536;
const USAGE: &str = "usage: layerxctl chain-id --rpc-url URL [--ca-cert DER_FILE]\n       layerxctl --version\n       layerxctl read-state --rpc-url URL --to HEX40 --data HEX [--block-height N] [--ca-cert DER_FILE]\n       layerxctl submit --rpc-url URL --transaction FILE [--ca-cert DER_FILE]\n       read-state defaults to pending; submit reads binary signed EIP-1559 bytes and prints receipted only after the receipt signature verifies under a pinned receipt key and submitted otherwise; HTTPS requires a pinned DER root";

fn options(arguments: &[String], submit: bool) -> Result<BTreeMap<String, String>, String> {
    let mut parsed = BTreeMap::new();
    for pair in arguments.chunks(2) {
        let [key, value] = pair else {
            return Err("option requires a value".to_owned());
        };
        let common = matches!(key.as_str(), "--rpc-url" | "--ca-cert");
        let command_option = if submit {
            key == "--transaction"
        } else {
            matches!(key.as_str(), "--to" | "--data" | "--block-height")
        };
        if !(common || command_option) {
            return Err(format!("unknown option {key}"));
        }
        if value.is_empty() || parsed.insert(key.clone(), value.clone()).is_some() {
            return Err(format!("empty or duplicate option {key}"));
        }
    }
    Ok(parsed)
}

fn required<'a>(options: &'a BTreeMap<String, String>, key: &str) -> Result<&'a str, String> {
    options
        .get(key)
        .map(String::as_str)
        .ok_or_else(|| format!("{key} is required"))
}

fn hex(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2 + 2);
    output.push_str("0x");
    for byte in bytes {
        let _ = write!(output, "{byte:02x}");
    }
    output
}

fn unhex(text: &str, maximum: usize) -> Result<Vec<u8>, String> {
    let digits = text
        .strip_prefix("0x")
        .ok_or_else(|| "hex bytes require the 0x prefix".to_owned())?;
    if !digits.len().is_multiple_of(2)
        || digits.len() / 2 > maximum
        || !digits.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("hex bytes must be even-length and within the message bound".to_owned());
    }
    digits
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            let pair = std::str::from_utf8(pair).map_err(|error| error.to_string())?;
            u8::from_str_radix(pair, 16).map_err(|error| error.to_string())
        })
        .collect()
}

fn input_file(path: &str, kind: &str, maximum: usize) -> Result<Vec<u8>, String> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    #[cfg(windows)]
    options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    let file = options
        .open(path)
        .map_err(|error| format!("{kind} file: {error}"))?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    #[cfg(windows)]
    if metadata.file_attributes() & 0x400 != 0 {
        return Err(format!("{kind} cannot be a reparse point"));
    }
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > maximum as u64 {
        return Err(format!(
            "{kind} must be a nonempty regular file within the {maximum}-byte bound"
        ));
    }
    let mut bytes = Vec::new();
    file.take(maximum as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.is_empty() || bytes.len() > maximum {
        return Err(format!("{kind} changed outside the {maximum}-byte bound"));
    }
    Ok(bytes)
}

fn quoted(text: &str) -> String {
    let mut output = String::with_capacity(text.len() + 2);
    output.push('"');
    for character in text.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            control if control <= '\u{1f}' => {
                let _ = write!(output, "\\u{:04x}", u32::from(control));
            }
            other => output.push(other),
        }
    }
    output.push('"');
    output
}

fn abi_length(word: &[u8]) -> Option<usize> {
    let (high, low) = word.split_at_checked(24)?;
    if high.iter().any(|byte| *byte != 0) {
        return None;
    }
    usize::try_from(u64::from_be_bytes(low.try_into().ok()?)).ok()
}

fn revert_reason(data: &[u8]) -> Option<&str> {
    let body = data.strip_prefix(&[0x08, 0xc3, 0x79, 0xa0])?;
    let (offset, rest) = body.split_at_checked(32)?;
    let (length, text) = rest.split_at_checked(32)?;
    if abi_length(offset)? != 32 {
        return None;
    }
    let length = abi_length(length)?;
    let padded = length.checked_next_multiple_of(32)?;
    if text.len() != padded || text.get(length..)?.iter().any(|byte| *byte != 0) {
        return None;
    }
    std::str::from_utf8(text.get(..length)?).ok()
}

fn revert_error(data: &[u8]) -> String {
    let reason = revert_reason(data);
    let known = reason.and_then(KnownResult::from_revert_reason);
    let class = match reason.map_or(Retriability::Terminal, Retriability::of_revert_reason) {
        Retriability::Terminal => "terminal",
        Retriability::Retriable => "retriable",
    };
    let code = reason
        .and_then(|text| text.split_once(": "))
        .map(|(code, _)| code)
        .filter(|code| {
            code.starts_with("LXP_")
                && code.len() > 4
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
        })
        .unwrap_or("LXP_UNKNOWN");
    let number = known.map_or_else(|| "null".to_owned(), |value| value.raw().to_string());
    let reason = reason.map_or_else(|| "null".to_owned(), quoted);
    format!(
        "{{\"code\":{},\"result_code\":{number},\"class\":\"{class}\",\"reason\":{reason}}}",
        quoted(code)
    )
}

fn rpc_error(error: &SequencerError) -> String {
    if let SequencerError::Rpc(refusal) = error {
        let data = refusal.data.as_ref().and_then(|data| {
            data.as_str()
                .or_else(|| data.get("data").and_then(|nested| nested.as_str()))
        });
        let bytes = data.and_then(|data| unhex(data, MAX_INPUT_BYTES).ok());
        if refusal.code == REVERT_CODE
            || bytes.as_deref().and_then(revert_reason).is_some()
            || refusal.message.starts_with("execution reverted")
        {
            let revert = revert_error(bytes.as_deref().unwrap_or(&[]));
            return format!(
                "{{\"rpc_code\":{},\"message\":{},\"revert\":{revert}}}",
                refusal.code,
                quoted(&refusal.message)
            );
        }
        let data = refusal
            .data
            .as_ref()
            .map_or_else(|| "null".to_owned(), ToString::to_string);
        return format!(
            "{{\"rpc_code\":{},\"message\":{},\"data\":{data}}}",
            refusal.code,
            quoted(&refusal.message)
        );
    }
    format!("{{\"transport_error\":{}}}", quoted(&format!("{error:?}")))
}

fn receipt_keys(client: &SequencerEndpoint) -> Result<Vec<SequencerAuthorization>, SequencerError> {
    client.receipt_keys().map(|keys| {
        keys.into_iter()
            .map(|key| {
                SequencerAuthorization::new(
                    key.key_id,
                    key.public_key,
                    key.first_height,
                    key.last_height,
                )
            })
            .collect()
    })
}

enum SubmitReceiptFailure {
    Check(ReceiptCheck),
    ReceiptView,
}

impl From<VerificationFailure> for SubmitReceiptFailure {
    fn from(failure: VerificationFailure) -> Self {
        Self::Check(failure.check)
    }
}

impl std::fmt::Display for SubmitReceiptFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Check(check) => write!(formatter, "{check:?}"),
            Self::ReceiptView => formatter.write_str("ReceiptView"),
        }
    }
}

fn verify_sequencer_signature(
    view: &ExecutedReceipt,
    keys: &[SequencerAuthorization],
    transaction_hash: [u8; 32],
) -> Result<ResultCode, SubmitReceiptFailure> {
    let receipt = layerx_proof::receipt::verify_sequencer_signature(
        &view.receipt,
        ReceiptKeys::HeightRanges(keys),
    )?;
    let protocol = receipt
        .protocol()
        .ok_or(SubmitReceiptFailure::Check(ReceiptCheck::ReceiptShape))?;
    if protocol.activity_id() != transaction_hash {
        return Err(SubmitReceiptFailure::Check(ReceiptCheck::ActivityId));
    }
    let mut chain = Sha256::new();
    chain.update(b"PAXEER/v1/sequence\0");
    chain.update(protocol.previous_state_root());
    chain.update(protocol.global_sequence().to_be_bytes());
    chain.update(protocol.activity_id());
    let resulting: [u8; 32] = chain.finalize().into();
    if protocol.resulting_state_root() != resulting {
        return Err(SubmitReceiptFailure::Check(
            ReceiptCheck::ResultingStateRoot,
        ));
    }
    let batch_id = protocol.batch_id();
    let height = u64::from_be_bytes(
        batch_id[24..]
            .try_into()
            .map_err(|_| SubmitReceiptFailure::ReceiptView)?,
    );
    let key = keys
        .iter()
        .find(|key| key.sequencer_id() == protocol.context_hash())
        .ok_or(SubmitReceiptFailure::ReceiptView)?;
    if view.tx_hash != protocol.activity_id()
        || view.seq != protocol.global_sequence()
        || view.height != height
        || view.success != (protocol.result_code() == 0)
        || view.key_id != protocol.context_hash()
        || view.signing_key != key.public_key()
    {
        return Err(SubmitReceiptFailure::ReceiptView);
    }
    let (summary, logs) = protocol
        .effects()
        .split_first()
        .ok_or(SubmitReceiptFailure::ReceiptView)?;
    let summary_body = summary.body();
    if summary.module_id() != 12
        || summary.ordinal() != 0
        || summary.event_type() != 0
        || summary.kind() != 1
        || summary.monetary()
        || summary.transfer_set_root() != [0; 32]
        || summary_body.len() < 109
        || logs.len() != view.logs.len()
    {
        return Err(SubmitReceiptFailure::ReceiptView);
    }
    let log_count = u32::from_be_bytes(
        summary_body[104..108]
            .try_into()
            .map_err(|_| SubmitReceiptFailure::ReceiptView)?,
    );
    if usize::try_from(log_count).ok() != Some(logs.len()) {
        return Err(SubmitReceiptFailure::ReceiptView);
    }
    for (index, (effect, log)) in logs.iter().zip(&view.logs).enumerate() {
        let body = effect.body();
        if effect.module_id() != 12
            || usize::from(effect.ordinal()) != index + 1
            || effect.event_type() != 0
            || effect.kind() != 3
            || effect.monetary()
            || effect.transfer_set_root() != [0; 32]
            || body.len() < 21
        {
            return Err(SubmitReceiptFailure::ReceiptView);
        }
        let topics = usize::from(body[20]);
        let data_hash: [u8; 32] = Sha256::digest(&log.data).into();
        if topics > 4
            || body.len() != 21 + 32 * topics + 32
            || log.address.as_slice() != &body[..20]
            || log.topics.len() != topics
            || !log
                .topics
                .iter()
                .zip(body[21..21 + 32 * topics].chunks_exact(32))
                .all(|(topic, signed)| topic.as_slice() == signed)
            || data_hash.as_slice() != &body[21 + 32 * topics..]
            || usize::try_from(log.log_index).ok() != Some(index)
        {
            return Err(SubmitReceiptFailure::ReceiptView);
        }
    }
    Ok(ResultCode::from_raw(protocol.result_code()))
}

fn registry_code(result: ResultCode) -> String {
    let Some(known) = result.known() else {
        return "LXP_UNKNOWN".to_owned();
    };
    let mut code = "LXP_".to_owned();
    for (index, character) in format!("{known:?}").chars().enumerate() {
        if index > 0 && character.is_ascii_uppercase() {
            code.push('_');
        }
        code.push(character.to_ascii_uppercase());
    }
    code
}

fn submit(client: &SequencerEndpoint, raw: &[u8]) -> Result<(String, ExitCode), String> {
    let local = layerx_crypto::evm_transaction::transaction_hash(raw);
    let hash = match client.send_raw_transaction(raw) {
        Ok(hash) if hash == [0; 32] => {
            return Err("submission returned a zero transaction hash".to_owned());
        }
        Ok(hash) if hash != local => {
            return Err(format!(
                "submission refused: transaction hash mismatch (local transaction hash: {})",
                hex(&local)
            ));
        }
        Ok(hash) => hash,
        Err(SequencerError::Unavailable) => {
            return Ok((
                format!(
                    "{{\"state\":\"submitted\",\"outcome\":\"unknown\",\"transaction_hash\":\"{}\"}}",
                    hex(&local)
                ),
                ExitCode::from(3),
            ));
        }
        Err(error) => return Err(format!("submission refused: {}", rpc_error(&error))),
    };
    let hash_text = hex(&hash);
    let receipt = match client.sequencer_receipt(&hash) {
        Ok(receipt) => receipt,
        Err(error) => {
            return Ok((format!("{{\"state\":\"submitted\",\"transaction_hash\":\"{hash_text}\",\"receipt_error\":{}}}", rpc_error(&error)), ExitCode::from(3)));
        }
    };
    let receipt = match receipt {
        Some(SequencerReceipt::Receipted(receipt) | SequencerReceipt::Committed { receipt, .. }) => receipt,
        _ => return Ok((format!("{{\"state\":\"submitted\",\"transaction_hash\":\"{hash_text}\",\"outcome\":\"unverified\"}}"), ExitCode::from(3))),
    };
    let keys = match receipt_keys(client) {
        Ok(keys) => keys,
        Err(error) => return Ok((format!("{{\"state\":\"submitted\",\"transaction_hash\":\"{hash_text}\",\"receipt_keys_error\":{}}}", rpc_error(&error)), ExitCode::from(3))),
    };
    let result = match verify_sequencer_signature(&receipt, &keys, hash) {
        Ok(result) => result,
        Err(failure) => return Ok((format!("{{\"state\":\"submitted\",\"transaction_hash\":\"{hash_text}\",\"verification_failure\":\"{failure}\"}}"), ExitCode::from(3))),
    };
    let class = match result.retriability() {
        Retriability::Terminal => "terminal",
        Retriability::Retriable => "retriable",
    };
    Ok((
        format!("{{\"state\":\"receipted\",\"transaction_hash\":\"{hash_text}\",\"code\":\"{}\",\"result_code\":{},\"class\":\"{class}\"}}", registry_code(result), result.raw()),
        if result.raw() == 0 { ExitCode::SUCCESS } else { ExitCode::FAILURE },
    ))
}

fn endpoint(parsed: &BTreeMap<String, String>) -> Result<SequencerEndpoint, String> {
    let certificate = parsed
        .get("--ca-cert")
        .map(|path| input_file(path, "certificate", MAX_CERTIFICATE_BYTES))
        .transpose()?;
    let roots: Vec<&[u8]> = certificate.as_deref().into_iter().collect();
    SequencerEndpoint::new(required(parsed, "--rpc-url")?, &roots)
        .map_err(|error| format!("RPC endpoint: {}", rpc_error(&error)))
}

/// Run the supported node CLI contract (see `--help`).
///
/// `read-state` uses `eth_call` at `pending` unless `--block-height` selects a
/// numeric height. `submit` reads binary signed EIP-1559 bytes, checks the
/// `eth_sendRawTransaction` hash against the local transaction hash, then fetches
/// `pax_sequencerReceipt` and the `px_getReceiptKeys` key envelope. Receipted and
/// committed responses both require canonical receipt verification by
/// `layerx_proof::receipt`, a key authorized at the receipt height, transaction
/// binding, the sequence root, and agreement with the signed effects and view.
/// Only then is `state=receipted` printed: exit 0 for result 0, exit 1 for an
/// executed failure. Unavailable or unverified receipts retain `state=submitted`
/// with exit 3; malformed input and refused requests return an error (exit 1).
/// This command does not establish block finality.
///
/// CLI transaction files and read data use the local 1,048,576-byte input bound;
/// pinned DER certificate files use a separate 65,536-byte bound. HTTPS requires
/// that certificate. Production uses the client, proof, types, crypto, SHA-256
/// and libc dependencies; layerx-wire is a dev dependency for receipt fixtures.
/// Receipt verification and read-state contracts are recorded in
/// `spec/layerx-merge/programme/records/cmd/layerxctl/src/repair_22_33_1078.kvx`.
pub(crate) fn run(arguments: &[String]) -> Result<(String, ExitCode), String> {
    let Some(command) = arguments.first() else {
        return Err(USAGE.to_owned());
    };
    if command == "--help" && arguments.len() == 1 {
        return Ok((USAGE.to_owned(), ExitCode::SUCCESS));
    }
    if command == "--version" && arguments.len() == 1 {
        return Ok((
            format!("layerxctl {}", env!("CARGO_PKG_VERSION")),
            ExitCode::SUCCESS,
        ));
    }
    if command == "chain-id" {
        let parsed = options(&arguments[1..], false)?;
        if parsed
            .keys()
            .any(|k| !matches!(k.as_str(), "--rpc-url" | "--ca-cert"))
        {
            return Err(USAGE.to_owned());
        }
        let id = endpoint(&parsed)?
            .chain_id()
            .map_err(|error| format!("chain ID: {}", rpc_error(&error)))?;
        return Ok((id.to_string(), ExitCode::SUCCESS));
    }
    let submitting = match command.as_str() {
        "read-state" => false,
        "submit" => true,
        _ => return Err(USAGE.to_owned()),
    };
    let parsed = options(&arguments[1..], submitting)?;
    let (raw, call) = if submitting {
        let raw = input_file(
            required(&parsed, "--transaction")?,
            "transaction",
            MAX_INPUT_BYTES,
        )?;
        if raw.first() != Some(&2) {
            return Err(
                "transaction must contain binary signed EIP-1559 (type 2) bytes".to_owned(),
            );
        }
        (Some(raw), None)
    } else {
        let to: [u8; 20] = unhex(required(&parsed, "--to")?, 20)?
            .try_into()
            .map_err(|_| "--to requires a 20-byte address".to_owned())?;
        let data = unhex(required(&parsed, "--data")?, MAX_INPUT_BYTES)?;
        let height = parsed
            .get("--block-height")
            .map(|text| {
                text.parse::<u64>()
                    .map_err(|error| format!("block height: {error}"))
            })
            .transpose()?;
        (None, Some((to, data, height)))
    };
    let client = endpoint(&parsed)?;
    if let Some(raw) = raw {
        return submit(&client, &raw);
    }
    let Some((to, data, height)) = call else {
        return Err(USAGE.to_owned());
    };
    let (answer, block) = if let Some(height) = height {
        (client.call_at(height, &to, &data), format!("{height:#x}"))
    } else {
        (client.call_pending(&to, &data), "pending".to_owned())
    };
    let answer = answer.map_err(|error| format!("state read refused: {}", rpc_error(&error)))?;
    Ok((
        format!(
            "{{\"block\":\"{block}\",\"to\":\"{}\",\"data\":\"{}\"}}",
            hex(&to),
            hex(&answer)
        ),
        ExitCode::SUCCESS,
    ))
}

fn main() -> ExitCode {
    match run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        Ok((output, status)) => {
            println!("{output}");
            status
        }
        Err(error) => {
            eprintln!("layerxctl: {error}");
            ExitCode::FAILURE
        }
    }
}
