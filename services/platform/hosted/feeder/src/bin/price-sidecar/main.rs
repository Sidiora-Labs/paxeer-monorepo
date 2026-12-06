//! Validator price sidecar: reads the Chainflow feed for every market once
//! per cadence and submits one signed `MsgSubmitPrices` Cosmos transaction.

pub mod health;
pub mod round;

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use layerx_oracle_feeder::chainflow::ChainflowConfig;
use layerx_oracle_feeder::cosmos_tx::{compressed_public_key, MAX_OBSERVATIONS};
use layerx_oracle_feeder::{hex_decode, http_agent};
use serde::Deserialize;
use zeroize::Zeroizing;

const DEFAULT_CADENCE_MS: u64 = 1000;
pub const DEFAULT_HEALTH_ADDR: &str = "[::]:8080";

fn default_cadence_ms() -> u64 {
    DEFAULT_CADENCE_MS
}

fn default_max_pending_submissions() -> usize {
    1
}

fn default_max_committed_reads_in_flight() -> usize {
    6
}

fn default_pending_submission_block_limit() -> u64 {
    round::PENDING_SUBMISSION_BLOCK_LIMIT
}

/// One pricefeed market: its on-chain id and its Chainflow request symbol.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct MarketConfig {
    pub market_id: u64,
    pub symbol: String,
}

/// The sidecar configuration file named by `PRICE_SIDECAR_CONFIG`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub chain_id: String,
    /// 20-byte operator address of the validator, hex.
    pub validator: String,
    /// 20-byte feed account of the registered feed key, hex.
    pub feed_account: String,
    pub gas_limit: u64,
    #[serde(default = "default_cadence_ms")]
    pub cadence_ms: u64,
    #[serde(default = "default_max_pending_submissions")]
    pub max_pending_submissions: usize,
    #[serde(default = "default_max_committed_reads_in_flight")]
    pub max_committed_reads_in_flight: usize,
    #[serde(default = "default_pending_submission_block_limit")]
    pub pending_submission_block_limit: u64,
    pub retry_backoff_ms: u64,
    pub retry_max_attempts: u32,
    pub chainflow: ChainflowConfig,
    pub markets: Vec<MarketConfig>,
}

impl Config {
    /// Reads and validates the configuration file.
    ///
    /// # Errors
    /// Refuses an unreadable or malformed file and the refusals of [`Config::validate`].
    pub fn load(path: &Path) -> Result<Self, String> {
        Self::load_with_stream(path).map(|(config, _)| config)
    }

    /// Loads optional stream settings without changing the legacy configuration fields.
    ///
    /// # Errors
    /// Refuses invalid configuration or stream settings.
    pub fn load_with_stream(
        path: &Path,
    ) -> Result<(Self, Option<layerx_oracle_feeder::stream::StreamConfig>), String> {
        let text =
            fs::read_to_string(path).map_err(|e| format!("config {}: {e}", path.display()))?;
        let mut value: serde_json::Value =
            serde_json::from_str(&text).map_err(|e| format!("config: {e}"))?;
        let stream = value
            .as_object_mut()
            .and_then(|object| object.remove("stream"))
            .map(serde_json::from_value::<layerx_oracle_feeder::stream::StreamConfig>)
            .transpose()
            .map_err(|e| format!("stream config: {e}"))?;
        if let Some(stream) = &stream {
            stream.validate()?;
        }
        let config: Self = serde_json::from_value(value).map_err(|e| format!("config: {e}"))?;
        config.validate()?;
        Ok((config, stream))
    }

    /// # Errors
    /// Names the first empty, zero or malformed field.
    pub fn validate(&self) -> Result<(), String> {
        for (field, value) in [
            ("chain_id", &self.chain_id),
            ("validator", &self.validator),
            ("feed_account", &self.feed_account),
            ("chainflow.base_url", &self.chainflow.base_url),
            ("chainflow.api_key_env", &self.chainflow.api_key_env),
        ] {
            if value.trim().is_empty() {
                return Err(format!("config field {field} is empty"));
            }
        }
        for (field, value) in [
            ("gas_limit", self.gas_limit),
            ("cadence_ms", self.cadence_ms),
            ("retry_backoff_ms", self.retry_backoff_ms),
            ("retry_max_attempts", u64::from(self.retry_max_attempts)),
            (
                "max_pending_submissions",
                self.max_pending_submissions as u64,
            ),
            (
                "max_committed_reads_in_flight",
                self.max_committed_reads_in_flight as u64,
            ),
            (
                "pending_submission_block_limit",
                self.pending_submission_block_limit,
            ),
            ("chainflow.timeout_ms", self.chainflow.timeout_ms),
            (
                "chainflow.max_quote_age_ms",
                self.chainflow.max_quote_age_ms,
            ),
        ] {
            if value == 0 {
                return Err(format!("config field {field} is zero"));
            }
        }
        address("validator", &self.validator)?;
        address("feed_account", &self.feed_account)?;
        self.validate_chainflow_transport(false)?;
        if self.markets.is_empty() {
            return Err("config field markets is empty".to_owned());
        }
        if self.markets.len() > MAX_OBSERVATIONS {
            return Err(format!(
                "config field markets lists {} markets, at most {MAX_OBSERVATIONS}",
                self.markets.len()
            ));
        }
        let mut ids = BTreeSet::new();
        let mut symbols = BTreeSet::new();
        for (index, market) in self.markets.iter().enumerate() {
            if market.symbol.is_empty()
                || !market
                    .symbol
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            {
                return Err(format!(
                    "config field markets[{index}].symbol must be upper-case letters and digits"
                ));
            }
            if !ids.insert(market.market_id) || !symbols.insert(market.symbol.as_str()) {
                return Err(format!(
                    "config field markets[{index}] repeats a market id or symbol"
                ));
            }
        }
        Ok(())
    }

    fn validate_chainflow_transport(&self, loopback: bool) -> Result<(), String> {
        let uri: ureq::http::Uri = self
            .chainflow
            .base_url
            .parse()
            .map_err(|_| "chainflow.base_url must be an HTTPS URL")?;
        let authority = uri
            .authority()
            .ok_or("chainflow.base_url requires a host")?;
        if authority.as_str().contains('@') || uri.host().is_none_or(str::is_empty) {
            return Err("chainflow.base_url must not contain credentials".to_owned());
        }
        if uri.scheme_str() == Some("https") {
            return Ok(());
        }
        if loopback && uri.scheme_str() == Some("http") {
            let host = uri
                .host()
                .unwrap_or_default()
                .trim_start_matches('[')
                .trim_end_matches(']');
            if host
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
            {
                return Ok(());
            }
        }
        Err("chainflow.base_url must use HTTPS".to_owned())
    }

    /// Retrieves a quote only after checking the credential transport.
    ///
    /// # Errors
    /// Returns a transport error for an invalid feed URL or request failure,
    /// and a feed error when the quote is invalid or stale.
    pub fn fetch_ticker(
        &self,
        agent: &ureq::Agent,
        symbol: &str,
        api_key: &str,
        now: impl FnOnce() -> u64,
    ) -> Result<layerx_oracle_feeder::chainflow::Ticker, layerx_oracle_feeder::chainflow::FetchError>
    {
        self.fetch_ticker_transport(agent, symbol, api_key, now, false)
    }

    fn fetch_ticker_transport(
        &self,
        agent: &ureq::Agent,
        symbol: &str,
        api_key: &str,
        now: impl FnOnce() -> u64,
        loopback: bool,
    ) -> Result<layerx_oracle_feeder::chainflow::Ticker, layerx_oracle_feeder::chainflow::FetchError>
    {
        use layerx_oracle_feeder::chainflow::{status_error, FetchError};
        self.validate_chainflow_transport(loopback)
            .map_err(FetchError::Transport)?;
        let mut response = self
            .chainflow
            .ticker_request(agent, symbol, api_key)?
            .config()
            .max_redirects(0)
            .build()
            .call()
            .map_err(|e| FetchError::Transport(e.to_string()))?;
        status_error(response.status().as_u16())?;
        let body = response
            .body_mut()
            .read_to_string()
            .map_err(|e| FetchError::Transport(e.to_string()))?;
        self.chainflow.parse_ticker(&body, symbol, now())
    }

    /// Plaintext transport exists only in test builds and only for literal loopback IPs.
    ///
    /// # Errors
    /// Returns a transport error for a non-loopback URL or request failure,
    /// and a feed error when the quote is invalid or stale.
    #[cfg(test)]
    pub fn fetch_ticker_loopback(
        &self,
        agent: &ureq::Agent,
        symbol: &str,
        api_key: &str,
        now: impl FnOnce() -> u64,
    ) -> Result<layerx_oracle_feeder::chainflow::Ticker, layerx_oracle_feeder::chainflow::FetchError>
    {
        self.fetch_ticker_transport(agent, symbol, api_key, now, true)
    }

    /// # Errors
    /// Refuses a malformed validator address.
    pub fn validator(&self) -> Result<[u8; 20], String> {
        address("validator", &self.validator)
    }

    /// # Errors
    /// Refuses a malformed feed account address.
    pub fn feed_account(&self) -> Result<[u8; 20], String> {
        address("feed_account", &self.feed_account)
    }
}

fn address(field: &str, text: &str) -> Result<[u8; 20], String> {
    let text = text.trim();
    hex_decode(text.strip_prefix("0x").unwrap_or(text))
        .ok()
        .and_then(|bytes| <[u8; 20]>::try_from(bytes).ok())
        .filter(|bytes| bytes.iter().any(|byte| *byte != 0))
        .ok_or_else(|| format!("config field {field} must be a non-zero 20-byte hex address"))
}

/// Reads a required process setting.
///
/// # Errors
/// Returns an error if the setting is absent.
pub fn env(name: &str) -> Result<String, String> {
    std::env::var(name).map_err(|_| format!("{name} is required"))
}

/// Wall-clock milliseconds since the Unix epoch.
#[must_use]
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Reads the feed key file: 32 raw bytes or 64 hex characters.
///
/// # Errors
/// Returns an error when the file cannot be read or the key is malformed.
pub fn load_secret(path: &Path) -> Result<Zeroizing<[u8; 32]>, String> {
    let raw =
        Zeroizing::new(fs::read(path).map_err(|e| format!("feed key {}: {e}", path.display()))?);
    let bytes: Zeroizing<Vec<u8>> = if raw.len() == 32 {
        Zeroizing::new(raw.to_vec())
    } else {
        let text = std::str::from_utf8(&raw).map_err(|_| "feed key is not hex")?;
        Zeroizing::new(hex_decode(text.trim())?)
    };
    if bytes.len() != 32 {
        return Err("feed key must be 32 bytes".to_owned());
    }
    let mut secret = Zeroizing::new([0u8; 32]);
    secret.copy_from_slice(&bytes);
    compressed_public_key(&secret)?;
    Ok(secret)
}

/// Runs configuration validation or the price submission loop.
///
/// # Errors
/// Returns an error when configuration, credentials, RPC access, or a round fails.
pub fn run(check_config: bool) -> Result<(), String> {
    let (config, stream) = Config::load_with_stream(&PathBuf::from(env("PRICE_SIDECAR_CONFIG")?))?;
    if check_config {
        println!("price-sidecar: config ok");
        return Ok(());
    }
    let secret = load_secret(&PathBuf::from(env("PRICE_SIDECAR_FEED_KEY_FILE")?))?;
    let api_key = config.chainflow.api_key()?;
    let state_dir = PathBuf::from(env("PRICE_SIDECAR_STATE_DIR")?);
    let health = std::env::var("PRICE_SIDECAR_HEALTH_ADDR")
        .unwrap_or_else(|_| DEFAULT_HEALTH_ADDR.to_owned());
    let agent = http_agent()?;
    let rpc = round::Rpc::new(
        agent.clone(),
        env("PRICE_SIDECAR_CONSENSUS_RPC_URL")?,
        env("PRICE_SIDECAR_EVM_RPC_URL")?,
    )?;
    let mut sidecar = round::start(&config, &rpc, secret, &state_dir)?;
    if let Some(stream) = stream {
        sidecar.set_stream(layerx_oracle_feeder::stream::StreamSource::start(
            stream,
            config.chainflow.clone(),
            config.markets.iter().map(|m| m.symbol.clone()).collect(),
        )?);
    }
    eprintln!("{}", start_report(&config));
    let metrics = Arc::new(Mutex::new(health::Metrics::default()));
    health::serve(&health, Arc::clone(&metrics), config.cadence_ms)?;
    let cadence = Duration::from_millis(config.cadence_ms);
    loop {
        let started = Instant::now();
        round::run_round(
            &config,
            &agent,
            &api_key,
            &rpc,
            &mut sidecar,
            &metrics,
            &state_dir,
        )?;
        thread::sleep(cadence.saturating_sub(started.elapsed()));
    }
}

/// The startup line describing the submission and committed-read bounds.
#[must_use]
pub fn start_report(config: &Config) -> String {
    format!(
        "price-sidecar: max_pending_submissions {}, max_committed_reads_in_flight {}, pending_submission_block_limit {}",
        config.max_pending_submissions,
        config.max_committed_reads_in_flight,
        config.pending_submission_block_limit,
    )
}

pub fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let check_config = match args.as_slice() {
        [] => false,
        [flag] if flag == "--check-config" => true,
        [flag] if flag == "--version" => {
            println!("price-sidecar {}", env!("CARGO_PKG_VERSION"));
            return;
        }
        _ => {
            eprintln!("usage: price-sidecar [--check-config | --version]");
            std::process::exit(2);
        }
    };
    if let Err(error) = run(check_config) {
        eprintln!("price-sidecar: {error}");
        std::process::exit(1);
    }
}
