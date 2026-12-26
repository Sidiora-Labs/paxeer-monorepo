//! Environment configuration of the indexer service.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::json;

use crate::abi::address_text;
use crate::codec::unhex_fixed;
use crate::follow::FollowPolicy;
use crate::paxeer::AttributeEncoding;
use crate::paxscan::PaxscanTls;
use crate::store::AssetRow;
use crate::transport::{Endpoint, Security};
use crate::IndexError;

const DEFAULT_LISTEN: &str = "127.0.0.1:8095";
const DEFAULT_POLL_MS: u64 = 1_000;
const DEFAULT_TIMEOUT_MS: u64 = 10_000;
const DEFAULT_MAX_UNITS_PER_STEP: u64 = 64;
const DEFAULT_BACKFILL_RANGE_BLOCKS: u64 = 1_000;
pub(crate) const DEFAULT_BACKFILL_BATCH_BLOCKS: u64 = 50;
pub(crate) const DEFAULT_BACKFILL_READERS: u64 = 8;

/// Where the Paxeer half reads from.
#[derive(Clone, Debug)]
pub struct PaxeerSource {
    pub evm: Endpoint,
    pub comet: Option<Endpoint>,
    pub start_block: u64,
    pub chain_id: Option<u64>,
    pub encoding: AttributeEncoding,
    pub policy: FollowPolicy,
    /// Maximum block or receipt calls per batch, for live steps and backfill.
    pub batch_blocks: usize,
    /// Maximum concurrent batch readers, for live steps and backfill.
    pub readers: usize,
}

/// The whole service configuration.
#[derive(Clone, Debug)]
pub struct Config {
    pub database: PathBuf,
    pub listen: SocketAddr,
    pub tls: bool,
    pub abi_dir: Option<PathBuf>,
    pub paxeer: Option<PaxeerSource>,
    pub pointers: Vec<AssetRow>,
    pub poll: Duration,
    /// The explorer API base for Paxeer history below the node walk.
    pub explorer: Option<Endpoint>,
}

/// The backfill mode's settings: `backfill --cutover-height N
/// [--range-blocks N]` plus the paxscan database environment.
#[derive(Clone, Eq, PartialEq)]
pub struct BackfillConfig {
    /// The last height the backfill indexes; live ingestion resumes after it.
    pub cutover: u64,
    /// Heights read from paxscan per step.
    pub range_blocks: u64,
    /// Maximum number of block or receipt calls in one JSON-RPC batch.
    pub batch_blocks: u64,
    /// Number of backfill batches read concurrently.
    pub readers: u64,
    /// The paxscan Postgres URL (`PAXSCAN_DATABASE_PUBLIC_URL`).
    pub paxscan_url: String,
    pub paxscan_tls: PaxscanTls,
}

impl std::fmt::Debug for BackfillConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("BackfillConfig")
            .field("cutover", &self.cutover)
            .field("range_blocks", &self.range_blocks)
            .field("batch_blocks", &self.batch_blocks)
            .field("readers", &self.readers)
            .field("paxscan_url", &"<redacted>")
            .field("paxscan_tls", &self.paxscan_tls)
            .finish()
    }
}

impl BackfillConfig {
    /// Parses the backfill arguments (after the `backfill` word) and reads
    /// the paxscan settings through `lookup`.
    ///
    /// # Errors
    /// Refuses a missing or malformed `--cutover-height`, an unknown
    /// argument, a missing `PAXSCAN_DATABASE_PUBLIC_URL`, and a missing
    /// TLS authentication choice.
    pub fn from_args<F>(args: &[String], lookup: &F) -> Result<Self, IndexError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let mut cutover = None;
        let mut range_blocks = number(
            lookup,
            "LAYERX_INDEXER_BACKFILL_RANGE_BLOCKS",
            DEFAULT_BACKFILL_RANGE_BLOCKS,
        )?;
        let (batch_blocks, readers) = read_limits(lookup)?;
        let mut rest = args.iter();
        while let Some(argument) = rest.next() {
            let (name, inline) = match argument.split_once('=') {
                Some((name, value)) => (name, Some(value.to_owned())),
                None => (argument.as_str(), None),
            };
            let mut value = || {
                inline
                    .clone()
                    .or_else(|| rest.next().cloned())
                    .ok_or_else(|| IndexError::Config(format!("{name} needs a value")))
            };
            let parse = |text: String| {
                text.trim()
                    .parse::<u64>()
                    .map_err(|_| IndexError::Config(format!("{name} must be a decimal number")))
            };
            match name {
                "--cutover-height" => cutover = Some(parse(value()?)?),
                "--range-blocks" => range_blocks = parse(value()?)?,
                other => {
                    return Err(IndexError::Config(format!(
                        "unknown backfill argument {other}"
                    )))
                }
            }
        }
        let cutover = cutover
            .ok_or_else(|| IndexError::Config("backfill needs --cutover-height".to_owned()))?;
        let paxscan_url = lookup("PAXSCAN_DATABASE_PUBLIC_URL").ok_or_else(|| {
            IndexError::Config("PAXSCAN_DATABASE_PUBLIC_URL is required for backfill".to_owned())
        })?;
        let paxscan_tls = match (
            lookup("LAYERX_INDEXER_PAXSCAN_CERT_SHA256"),
            lookup("LAYERX_INDEXER_PAXSCAN_TLS_UNAUTHENTICATED").as_deref(),
        ) {
            (Some(pin), _) => PaxscanTls::PinnedLeaf(unhex_fixed::<32>(pin.trim()).map_err(
                |_| {
                    IndexError::Config(
                        "LAYERX_INDEXER_PAXSCAN_CERT_SHA256 must be 32 bytes of hex".to_owned(),
                    )
                },
            )?),
            (None, Some("1")) => PaxscanTls::Unauthenticated,
            (None, _) => {
                return Err(IndexError::Config(
                    "set LAYERX_INDEXER_PAXSCAN_CERT_SHA256 to pin the paxscan certificate, or LAYERX_INDEXER_PAXSCAN_TLS_UNAUTHENTICATED=1 to accept it unauthenticated"
                        .to_owned(),
                ))
            }
        };
        Ok(Self {
            cutover,
            range_blocks: range_blocks.max(1),
            batch_blocks,
            readers,
            paxscan_url,
            paxscan_tls,
        })
    }
}

fn read_limits<F>(lookup: &F) -> Result<(u64, u64), IndexError>
where
    F: Fn(&str) -> Option<String>,
{
    let batch_blocks = bounded_number(
        lookup,
        "LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS",
        DEFAULT_BACKFILL_BATCH_BLOCKS,
        1,
        200,
    )?;
    let readers = bounded_number(
        lookup,
        "LAYERX_INDEXER_BACKFILL_READERS",
        DEFAULT_BACKFILL_READERS,
        1,
        32,
    )?;
    Ok((batch_blocks, readers))
}
fn bounded_number<F>(
    lookup: &F,
    name: &str,
    default: u64,
    minimum: u64,
    maximum: u64,
) -> Result<u64, IndexError>
where
    F: Fn(&str) -> Option<String>,
{
    let value = number(lookup, name, default)?;
    if (minimum..=maximum).contains(&value) {
        Ok(value)
    } else {
        Err(IndexError::Config(format!(
            "{name} must be between {minimum} and {maximum}"
        )))
    }
}

fn number<F>(lookup: &F, name: &str, default: u64) -> Result<u64, IndexError>
where
    F: Fn(&str) -> Option<String>,
{
    lookup(name).map_or(Ok(default), |text| {
        text.trim()
            .parse()
            .map_err(|_| IndexError::Config(format!("{name} must be a decimal number")))
    })
}

fn optional_number<F>(lookup: &F, name: &str) -> Result<Option<u64>, IndexError>
where
    F: Fn(&str) -> Option<String>,
{
    lookup(name)
        .map(|text| {
            text.trim()
                .parse()
                .map_err(|_| IndexError::Config(format!("{name} must be a decimal number")))
        })
        .transpose()
}

/// Parses `0xaddress=denom,...` into pointer asset registrations.
///
/// # Errors
/// Refuses a malformed entry.
pub fn parse_pointers(text: &str) -> Result<Vec<AssetRow>, IndexError> {
    text.split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| {
            let (address, denom) = entry.split_once('=').ok_or_else(|| {
                IndexError::Config(format!("pointer {entry} is not address=denom"))
            })?;
            let address = address_text(unhex_fixed::<20>(address.trim())?);
            let denom = denom.trim();
            if denom.is_empty() {
                return Err(IndexError::Config(format!("pointer {entry} has no denom")));
            }
            Ok(AssetRow {
                asset: format!("evm:{address}"),
                chain: crate::paxeer::CHAIN.to_owned(),
                kind: "pointer".to_owned(),
                address: Some(address),
                denom: Some(denom.to_owned()),
                metadata: json!({}),
            })
        })
        .collect()
}

impl Config {
    /// Reads the process environment.
    ///
    /// # Errors
    /// Refuses a missing database path, a malformed value, or an endpoint
    /// whose security policy cannot be satisfied.
    pub fn from_environment() -> Result<Self, IndexError> {
        Self::from_lookup(&|name: &str| std::env::var(name).ok())
    }

    /// Reads configuration through `lookup`.
    ///
    /// # Errors
    /// As [`Config::from_environment`].
    pub fn from_lookup<F>(lookup: &F) -> Result<Self, IndexError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let names_only = lookup("LAYERX_INDEXER_NAMES_ONLY").as_deref() == Some("1");
        let database = lookup("LAYERX_INDEXER_DB")
            .map(PathBuf::from)
            .or_else(|| names_only.then(|| PathBuf::from("/data/state/indexer.sqlite")))
            .ok_or_else(|| IndexError::Config("LAYERX_INDEXER_DB is required".to_owned()))?;
        let listen = lookup("LAYERX_INDEXER_LISTEN")
            .unwrap_or_else(|| DEFAULT_LISTEN.to_owned())
            .parse()
            .map_err(|_| IndexError::Config("LAYERX_INDEXER_LISTEN is not host:port".to_owned()))?;
        let timeout = Duration::from_millis(number(
            lookup,
            "LAYERX_INDEXER_TIMEOUT_MS",
            DEFAULT_TIMEOUT_MS,
        )?);
        let allow_remote = lookup("LAYERX_INDEXER_ALLOW_REMOTE_PLAINTEXT").as_deref() == Some("1");
        let endpoint = |url_name: &str, ca_name: &str| -> Result<Option<Endpoint>, IndexError> {
            let Some(url) = lookup(url_name) else {
                return Ok(None);
            };
            let security =
                match lookup(ca_name) {
                    Some(path) => Security::PinnedTls(std::fs::read(&path).map_err(|error| {
                        IndexError::Config(format!("{ca_name} {path}: {error}"))
                    })?),
                    None => Security::Plaintext { allow_remote },
                };
            Endpoint::parse(&url, security, timeout).map(Some)
        };
        let fixed_depth = optional_number(lookup, "LAYERX_INDEXER_FINALITY_DEPTH")?;
        let max_units_per_step = number(
            lookup,
            "LAYERX_INDEXER_MAX_UNITS_PER_STEP",
            DEFAULT_MAX_UNITS_PER_STEP,
        )?
        .max(1);
        let policy = |default_depth| FollowPolicy {
            finality_depth: fixed_depth.unwrap_or(default_depth),
            max_units_per_step,
        };
        let (batch_blocks, readers) = read_limits(lookup)?;
        let encoding = match lookup("LAYERX_INDEXER_COMET_ATTRIBUTES").as_deref() {
            None | Some("base64") => AttributeEncoding::Base64,
            Some("plain") => AttributeEncoding::Plain,
            Some(other) => {
                return Err(IndexError::Config(format!(
                    "LAYERX_INDEXER_COMET_ATTRIBUTES {other} is neither base64 nor plain"
                )))
            }
        };
        let comet = endpoint("LAYERX_INDEXER_COMET_URL", "LAYERX_INDEXER_COMET_CA_DER")?;
        let names = crate::names::NamesConfig::from_lookup(lookup)?;
        if names_only {
            if names.is_none() {
                return Err(IndexError::Config(
                    "Set LAYERX_INDEXER_NAMES_ADDRESS or all five names role addresses".to_owned(),
                ));
            }
            if lookup("LAYERX_INDEXER_START_BLOCK").is_none() {
                return Err(IndexError::Config(
                    "LAYERX_INDEXER_START_BLOCK is required for names-only indexing".to_owned(),
                ));
            }
        }
        let paxeer = endpoint("LAYERX_INDEXER_EVM_URL", "LAYERX_INDEXER_EVM_CA_DER")?
            .map(|evm| -> Result<PaxeerSource, IndexError> {
                Ok(PaxeerSource {
                    evm,
                    comet: comet.clone(),
                    start_block: number(lookup, "LAYERX_INDEXER_START_BLOCK", 1)?,
                    chain_id: optional_number(lookup, "LAYERX_INDEXER_EVM_CHAIN_ID")?,
                    encoding,
                    policy: policy(0),
                    batch_blocks: usize::try_from(batch_blocks)
                        .map_err(|_| IndexError::Config("batch size exceeds usize".to_owned()))?,
                    readers: usize::try_from(readers)
                        .map_err(|_| IndexError::Config("readers exceed usize".to_owned()))?,
                })
            })
            .transpose()?;
        let explorer = endpoint(
            "LAYERX_INDEXER_EXPLORER_URL",
            "LAYERX_INDEXER_EXPLORER_CA_DER",
        )?;
        if explorer.is_some() && paxeer.is_none() {
            return Err(IndexError::Config(
                "LAYERX_INDEXER_EXPLORER_URL needs LAYERX_INDEXER_EVM_URL for its start block"
                    .to_owned(),
            ));
        }
        if paxeer.is_none() && (names_only || names.is_none()) {
            return Err(IndexError::Config("set LAYERX_INDEXER_EVM_URL".to_owned()));
        }
        Ok(Self {
            database,
            listen,
            tls: lookup("LAYERX_INDEXER_TLS_CERT_DER").is_some(),
            abi_dir: lookup("LAYERX_INDEXER_ABI_DIR").map(PathBuf::from),
            paxeer,
            pointers: parse_pointers(&lookup("LAYERX_INDEXER_POINTERS").unwrap_or_default())?,
            poll: Duration::from_millis(
                number(lookup, "LAYERX_INDEXER_POLL_MS", DEFAULT_POLL_MS)?.max(1),
            ),
            explorer,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn settlement_variables_are_not_read() {
        let settlement_values = [
            ("LAYERX_INDEXER_SETTLEMENT_POLICY", "invalid\0policy"),
            ("LAYERX_INDEXER_GENESIS_TRUST", "invalid\0trust"),
            ("LAYERX_INDEXER_INITIAL_SEQUENCER_KEY", "not-32-byte-hex"),
            // An obsolete socket variable must not influence node RPC configuration.
            ("LAYERX_INDEXER_LNI_SOCKET", ""),
        ];
        let mut values: BTreeMap<&str, &str> = [
            ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
            ("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545"),
        ]
        .into_iter()
        .collect();
        values.extend(settlement_values);
        let reads = std::cell::RefCell::new(Vec::new());
        let config = Config::from_lookup(&|name: &str| {
            reads.borrow_mut().push(name.to_owned());
            values.get(name).map(|value| (*value).to_owned())
        })
        .unwrap_or_else(|error| {
            panic!(
                "{}: {error:?}",
                "EVM configuration ignores malformed settlement variables"
            )
        });

        assert_eq!(config.database, PathBuf::from("/tmp/indexer.sqlite"));
        let paxeer = config.paxeer.unwrap_or_else(|| panic!("EVM source"));
        assert!(paxeer.comet.is_none());
        assert_eq!(paxeer.start_block, 1);
        assert_eq!(paxeer.policy.finality_depth, 0);
        for (name, _) in settlement_values {
            assert!(
                !reads.borrow().iter().any(|read| read == name),
                "retired settlement variable was read: {name}"
            );
        }
    }

    #[test]
    fn relay_variables_are_not_read() {
        let relay_values = [
            ("LAYERX_INDEXER_RELAY_URL", "invalid\0relay"),
            ("LAYERX_INDEXER_RELAY_CA_DER", "invalid\0certificate"),
            ("LAYERX_INDEXER_START_BATCH", "not-a-batch"),
            ("LAYERX_INDEXER_BATCH_INTERVAL_MS", "not-an-interval"),
            ("LAYERX_INDEXER_CHALLENGE_WINDOW_SECONDS", "not-a-window"),
        ];
        let mut values: BTreeMap<&str, &str> = [
            ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
            ("LAYERX_INDEXER_RELAY_URL", "http://127.0.0.1:7000"),
        ]
        .into_iter()
        .collect();
        let reads = std::cell::RefCell::new(Vec::new());
        let lookup = |name: &str| {
            reads.borrow_mut().push(name.to_owned());
            values.get(name).map(|value| (*value).to_owned())
        };
        match Config::from_lookup(&lookup) {
            Err(IndexError::Config(message)) => assert_eq!(message, "set LAYERX_INDEXER_EVM_URL"),
            other => panic!("relay-only configuration must require an EVM source: {other:?}"),
        }
        for (name, _) in relay_values {
            assert!(
                !reads.borrow().iter().any(|read| read == name),
                "retired relay variable was read: {name}"
            );
        }

        values.insert("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545");
        values.extend(relay_values);
        reads.borrow_mut().clear();
        let config = Config::from_lookup(&|name: &str| {
            reads.borrow_mut().push(name.to_owned());
            values.get(name).map(|value| (*value).to_owned())
        })
        .unwrap_or_else(|error| {
            panic!(
                "{}: {error:?}",
                "EVM configuration ignores malformed relay, batch and window variables"
            )
        });
        assert_eq!(config.database, PathBuf::from("/tmp/indexer.sqlite"));
        let paxeer = config.paxeer.unwrap_or_else(|| panic!("EVM source"));
        assert!(paxeer.comet.is_none());
        assert_eq!(paxeer.start_block, 1);
        assert_eq!(paxeer.policy.finality_depth, 0);
        for (name, _) in relay_values {
            assert!(
                !reads.borrow().iter().any(|read| read == name),
                "retired relay variable was read: {name}"
            );
        }
    }

    #[test]
    fn paxeer_source_is_final_at_block_commit() {
        for window in ["0", "30", "18446744073709551615"] {
            for block_time in [
                None,
                Some("0"),
                Some("1"),
                Some("500"),
                Some("3000"),
                Some("18446744073709551615"),
            ] {
                for fixed_depth in [None, Some("3")] {
                    let mut values: BTreeMap<&str, &str> = [
                        ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
                        ("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545"),
                        ("LAYERX_INDEXER_RELAY_URL", "http://127.0.0.1:7000"),
                        ("LAYERX_INDEXER_CHALLENGE_WINDOW_SECONDS", window),
                        ("LAYERX_INDEXER_MAX_UNITS_PER_STEP", "7"),
                    ]
                    .into_iter()
                    .collect();
                    if let Some(block_time) = block_time {
                        values.insert("LAYERX_INDEXER_BLOCK_TIME_MS", block_time);
                    }
                    if let Some(fixed_depth) = fixed_depth {
                        values.insert("LAYERX_INDEXER_FINALITY_DEPTH", fixed_depth);
                    }
                    let config = Config::from_lookup(&|name: &str| {
                        values.get(name).map(|value| (*value).to_owned())
                    })
                    .unwrap_or_else(|error| panic!("{error}"));
                    let paxeer = config.paxeer.unwrap_or_else(|| panic!("paxeer source"));
                    assert_eq!(
                        paxeer.policy.finality_depth,
                        if fixed_depth.is_some() { 3 } else { 0 }
                    );
                    assert_eq!(paxeer.policy.max_units_per_step, 7);
                }
            }
        }
    }

    #[test]
    fn environment_builds_evm_and_comet_sources() {
        let values: BTreeMap<&str, &str> = [
            ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
            ("LAYERX_INDEXER_RELAY_URL", "http://127.0.0.1:7000"),
            ("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545"),
            ("LAYERX_INDEXER_COMET_URL", "http://127.0.0.1:26657"),
            ("LAYERX_INDEXER_CHALLENGE_WINDOW_SECONDS", "30"),
            ("LAYERX_INDEXER_BLOCK_TIME_MS", "500"),
            (
                "LAYERX_INDEXER_POINTERS",
                "0x00000000000000000000000000000000000000Aa=upax",
            ),
        ]
        .into_iter()
        .collect();
        let config =
            Config::from_lookup(&|name: &str| values.get(name).map(|value| (*value).to_owned()))
                .unwrap_or_else(|error| panic!("{error}"));
        let paxeer = config.paxeer.unwrap_or_else(|| panic!("paxeer source"));
        assert_eq!(paxeer.policy.finality_depth, 0);
        assert!(paxeer.comet.is_some());
        assert_eq!(
            paxeer.evm.security(),
            &Security::Plaintext {
                allow_remote: false
            }
        );
        assert_eq!(
            paxeer
                .comet
                .as_ref()
                .unwrap_or_else(|| panic!("Comet source"))
                .security(),
            &Security::Plaintext {
                allow_remote: false
            }
        );
        assert_eq!(config.pointers.len(), 1);
        assert_eq!(
            config.pointers[0].address.as_deref(),
            Some("0x00000000000000000000000000000000000000aa")
        );
        let remote: BTreeMap<&str, &str> = [
            ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
            ("LAYERX_INDEXER_EVM_URL", "http://paxeer.example:8545"),
        ]
        .into_iter()
        .collect();
        assert!(Config::from_lookup(&|name: &str| remote
            .get(name)
            .map(|value| (*value).to_owned()))
        .is_err());
    }

    #[test]
    fn live_batch_configuration_uses_backfill_defaults_and_bounds() {
        let mut values: BTreeMap<&str, &str> = [
            ("LAYERX_INDEXER_DB", "/tmp/indexer.sqlite"),
            ("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545"),
        ]
        .into_iter()
        .collect();
        let source = |values: &BTreeMap<&str, &str>| {
            Config::from_lookup(&|name| values.get(name).map(|value| (*value).to_owned()))
                .unwrap_or_else(|error| panic!("{error}"))
                .paxeer
                .unwrap_or_else(|| panic!("EVM source"))
        };
        let defaults = source(&values);
        assert_eq!(defaults.batch_blocks, 50);
        assert_eq!(defaults.readers, 8);
        assert_eq!(defaults.policy.max_units_per_step, 64);
        for (batch_blocks, readers) in [("1", "32"), ("200", "1")] {
            values.insert("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", batch_blocks);
            values.insert("LAYERX_INDEXER_BACKFILL_READERS", readers);
            let configured = source(&values);
            assert_eq!(configured.batch_blocks.to_string(), batch_blocks);
            assert_eq!(configured.readers.to_string(), readers);
        }
        for (name, value) in [
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "0"),
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "201"),
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "many"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "0"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "33"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "many"),
        ] {
            values.insert("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "50");
            values.insert("LAYERX_INDEXER_BACKFILL_READERS", "8");
            values.insert(name, value);
            let result =
                Config::from_lookup(&|name| values.get(name).map(|value| (*value).to_owned()));
            assert!(
                matches!(result, Err(IndexError::Config(message)) if message.contains(name)),
                "{name}={value} must be refused"
            );
        }
    }

    #[test]
    fn names_only_requires_address_node_and_start_block() {
        let values = BTreeMap::from([
            ("LAYERX_INDEXER_NAMES_ONLY", "1"),
            (
                "LAYERX_INDEXER_NAMES_ADDRESS",
                "0x0000000000000000000000000000000000001abc",
            ),
            ("LAYERX_INDEXER_EVM_URL", "http://127.0.0.1:8545"),
            ("LAYERX_INDEXER_START_BLOCK", "800"),
        ]);
        for missing in [
            "LAYERX_INDEXER_NAMES_ADDRESS",
            "LAYERX_INDEXER_EVM_URL",
            "LAYERX_INDEXER_START_BLOCK",
        ] {
            let mut partial = values.clone();
            partial.remove(missing);
            let error =
                Config::from_lookup(&|name| partial.get(name).map(|value| (*value).to_owned()))
                    .unwrap_err();
            assert!(matches!(error, IndexError::Config(message) if message.contains(missing)));
        }
        let config = Config::from_lookup(&|name| values.get(name).map(|value| (*value).to_owned()))
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(config.paxeer.map(|source| source.start_block), Some(800));
    }

    #[test]
    fn backfill_batch_configuration_defaults_bounds_and_refusals() {
        let mut values: BTreeMap<&str, &str> = [
            (
                "PAXSCAN_DATABASE_PUBLIC_URL",
                "postgres://localhost/paxscan",
            ),
            (
                "LAYERX_INDEXER_PAXSCAN_CERT_SHA256",
                "abababababababababababababababababababababababababababababababab",
            ),
        ]
        .into_iter()
        .collect();
        let defaults = BackfillConfig::from_args(&["--cutover-height=10".to_owned()], &|name| {
            values.get(name).map(|value| (*value).to_owned())
        })
        .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(defaults.batch_blocks, 50);
        assert_eq!(defaults.readers, 8);

        values.insert("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "1");
        values.insert("LAYERX_INDEXER_BACKFILL_READERS", "32");
        let bounds = BackfillConfig::from_args(&["--cutover-height=10".to_owned()], &|name| {
            values.get(name).map(|value| (*value).to_owned())
        })
        .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(bounds.batch_blocks, 1);
        assert_eq!(bounds.readers, 32);

        values.insert("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "200");
        values.insert("LAYERX_INDEXER_BACKFILL_READERS", "1");
        let bounds = BackfillConfig::from_args(&["--cutover-height=10".to_owned()], &|name| {
            values.get(name).map(|value| (*value).to_owned())
        })
        .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(bounds.batch_blocks, 200);
        assert_eq!(bounds.readers, 1);

        for (name, value) in [
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "0"),
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "201"),
            ("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "many"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "0"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "33"),
            ("LAYERX_INDEXER_BACKFILL_READERS", "many"),
        ] {
            values.insert("LAYERX_INDEXER_BACKFILL_BATCH_BLOCKS", "50");
            values.insert("LAYERX_INDEXER_BACKFILL_READERS", "8");
            values.insert(name, value);
            let error = BackfillConfig::from_args(&["--cutover-height=10".to_owned()], &|name| {
                values.get(name).map(|value| (*value).to_owned())
            })
            .err()
            .unwrap_or_else(|| panic!("{name}={value} must be refused"));
            assert!(error.to_string().contains(name), "{error}");
        }
    }
}
