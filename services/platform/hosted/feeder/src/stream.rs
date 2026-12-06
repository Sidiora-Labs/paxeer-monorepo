//! Gateway index subscriptions with bounded reconnects and observation freshness.

use std::collections::BTreeMap;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{json, value::RawValue};
use tungstenite::{client::IntoClientRequest, stream::MaybeTlsStream, Message, WebSocket};

use crate::chainflow::{ChainflowConfig, FetchError, Ticker};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct StreamConfig {
    pub url: String,
    pub max_quote_age_ms: u64,
    pub reconnect_backoff_ms: u64,
    pub reconnect_max_backoff_ms: u64,
    pub timeout_ms: u64,
}

impl StreamConfig {
    /// # Errors
    /// Refuses credentials, insecure remote endpoints and invalid timing bounds.
    pub fn validate(&self) -> Result<(), String> {
        let request = self
            .url
            .as_str()
            .into_client_request()
            .map_err(|_| "stream URL is invalid")?;
        let uri = request.uri();
        let host = uri.host().ok_or("stream URL requires a host")?;
        let loopback = host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
        if uri.authority().is_some_and(|a| a.as_str().contains('@'))
            || uri.query().is_some()
            || !(uri.scheme_str() == Some("wss") || (loopback && uri.scheme_str() == Some("ws")))
        {
            return Err(
                "stream requires WSS (WS only on loopback), without credentials or query"
                    .to_owned(),
            );
        }
        if self.max_quote_age_ms == 0
            || self.timeout_ms == 0
            || self.reconnect_backoff_ms == 0
            || self.reconnect_max_backoff_ms < self.reconnect_backoff_ms
        {
            return Err("stream timing bounds are invalid".to_owned());
        }
        Ok(())
    }

    #[must_use]
    pub fn reconnect_delay(&self, failures: u32) -> Duration {
        Duration::from_millis(
            self.reconnect_backoff_ms
                .saturating_mul(1_u64.checked_shl(failures.min(63)).unwrap_or(u64::MAX))
                .min(self.reconnect_max_backoff_ms),
        )
    }
}

#[derive(Default)]
struct State {
    quotes: BTreeMap<String, Ticker>,
    sequences: BTreeMap<String, (String, u64)>,
}

/// A cloneable view of the latest validated observations.
#[derive(Clone, Default)]
pub struct StreamCache(Arc<Mutex<State>>);

#[derive(Deserialize)]
struct Frame<'a> {
    topic: String,
    #[serde(rename = "snapshotId")]
    snapshot_id: String,
    seq: u64,
    #[serde(default)]
    snapshot: bool,
    #[serde(borrow)]
    data: &'a RawValue,
}

impl StreamCache {
    /// Accepts a snapshot or the next update for an explicitly subscribed symbol.
    ///
    /// # Errors
    /// Refuses malformed frames, sequence gaps and every REST observation refusal.
    pub fn ingest(
        &self,
        body: &str,
        symbols: &[String],
        feed: &ChainflowConfig,
        now_ms: u64,
    ) -> Result<(), FetchError> {
        let frame: Frame<'_> = serde_json::from_str(body)
            .map_err(|_| FetchError::Transport("invalid index frame".to_owned()))?;
        let symbol = frame
            .topic
            .strip_suffix("@index")
            .filter(|s| symbols.iter().any(|v| v == s))
            .ok_or(FetchError::Symbol)?;
        let ticker = feed.parse_ticker(frame.data.get(), symbol, now_ms)?;
        let mut state = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if frame.snapshot_id.is_empty()
            || (!frame.snapshot
                && !state.sequences.get(symbol).is_some_and(|(id, seq)| {
                    id == &frame.snapshot_id && seq.checked_add(1) == Some(frame.seq)
                }))
        {
            state.quotes.remove(symbol);
            state.sequences.remove(symbol);
            return Err(FetchError::Transport(
                "index stream requires a snapshot".to_owned(),
            ));
        }
        state
            .sequences
            .insert(symbol.to_owned(), (frame.snapshot_id, frame.seq));
        if state
            .quotes
            .get(symbol)
            .is_none_or(|old| old.observed_at_ms <= ticker.observed_at_ms)
        {
            state.quotes.insert(symbol.to_owned(), ticker);
        }
        Ok(())
    }

    #[must_use]
    pub fn fresh(&self, symbol: &str, now_ms: u64, max_age_ms: u64) -> Option<Ticker> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .quotes
            .get(symbol)
            .filter(|quote| fresh(quote, now_ms, max_age_ms))
            .cloned()
    }

    fn clear(&self) {
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = State::default();
    }
}

fn fresh(ticker: &Ticker, now_ms: u64, max_age_ms: u64) -> bool {
    ticker.observed_at_ms <= now_ms && now_ms - ticker.observed_at_ms <= max_age_ms
}

/// Chooses the newest fresh observation, preferring the stream on equal timestamps.
///
/// # Errors
/// Returns the poll error when neither source is usable, or Stale for an expired poll.
pub fn newest_fresh(
    stream: Option<Ticker>,
    poll: Result<Ticker, FetchError>,
    now_ms: u64,
    max_age_ms: u64,
) -> Result<Ticker, FetchError> {
    let stream = stream.filter(|quote| fresh(quote, now_ms, max_age_ms));
    let poll = poll.and_then(|quote| {
        if fresh(&quote, now_ms, max_age_ms) {
            Ok(quote)
        } else {
            Err(FetchError::Stale)
        }
    });
    match (stream, poll) {
        (Some(stream), Ok(poll)) if poll.observed_at_ms > stream.observed_at_ms => Ok(poll),
        (Some(stream), _) => Ok(stream),
        (None, poll) => poll,
    }
}

/// Owns the background connection; dropping it stops subscriptions and reconnects.
pub struct StreamSource {
    pub cache: StreamCache,
    pub max_quote_age_ms: u64,
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl StreamSource {
    /// # Errors
    /// Refuses invalid settings, symbols, or failure to start the reader thread.
    pub fn start(
        config: StreamConfig,
        feed: ChainflowConfig,
        symbols: Vec<String>,
    ) -> Result<Self, String> {
        config.validate()?;
        if symbols.is_empty()
            || symbols.iter().any(|s| {
                s.is_empty()
                    || !s
                        .bytes()
                        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            })
        {
            return Err("stream symbols must be uppercase letters and digits".to_owned());
        }
        let cache = StreamCache::default();
        let stop = Arc::new(AtomicBool::new(false));
        let reader_cache = cache.clone();
        let reader_stop = Arc::clone(&stop);
        let max_quote_age_ms = config.max_quote_age_ms.min(feed.max_quote_age_ms);
        let worker = thread::Builder::new()
            .name("price-index-stream".to_owned())
            .spawn(move || {
                let mut failures = 0_u32;
                while !reader_stop.load(Ordering::Relaxed) {
                    let received = session(&config, &feed, &symbols, &reader_cache, &reader_stop);
                    reader_cache.clear();
                    if received {
                        failures = 0;
                    }
                    if reader_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    thread::park_timeout(config.reconnect_delay(failures));
                    failures = failures.saturating_add(1);
                }
            })
            .map_err(|_| "cannot start index stream")?;
        Ok(Self {
            cache,
            max_quote_age_ms,
            stop,
            worker: Some(worker),
        })
    }
}

impl Drop for StreamSource {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(worker) = self.worker.take() {
            worker.thread().unpark();
            let _ = worker.join();
        }
    }
}

fn connect(config: &StreamConfig) -> Option<WebSocket<MaybeTlsStream<TcpStream>>> {
    let request = config.url.as_str().into_client_request().ok()?;
    let uri = request.uri();
    let port = uri
        .port_u16()
        .unwrap_or(if uri.scheme_str() == Some("wss") {
            443
        } else {
            80
        });
    let host = uri.host()?.trim_matches(['[', ']']);
    let timeout = Duration::from_millis(config.timeout_ms);
    let tcp = (host, port)
        .to_socket_addrs()
        .ok()?
        .find_map(|addr| TcpStream::connect_timeout(&addr, timeout).ok())?;
    tcp.set_read_timeout(Some(timeout)).ok()?;
    tcp.set_write_timeout(Some(timeout)).ok()?;
    let options = tungstenite::protocol::WebSocketConfig::default()
        .max_message_size(Some(64 * 1024))
        .max_frame_size(Some(64 * 1024));
    tungstenite::client_tls_with_config(request, tcp, Some(options), None)
        .ok()
        .map(|(socket, _)| socket)
}

fn session(
    config: &StreamConfig,
    feed: &ChainflowConfig,
    symbols: &[String],
    cache: &StreamCache,
    stop: &AtomicBool,
) -> bool {
    let Some(mut socket) = connect(config) else {
        return false;
    };
    for symbol in symbols {
        if socket
            .send(Message::Text(
                json!({"event":"subscribe", "topic":format!("{symbol}@index")})
                    .to_string()
                    .into(),
            ))
            .is_err()
        {
            return false;
        }
    }
    let mut received = false;
    let mut last_update = Instant::now();
    while !stop.load(Ordering::Relaxed)
        && last_update.elapsed() <= Duration::from_millis(config.max_quote_age_ms)
    {
        match socket.read() {
            Ok(Message::Text(body)) => {
                // Control frames never refresh the observation freshness timer.
                let control = serde_json::from_str::<BTreeMap<String, &RawValue>>(&body).ok();
                if let Some(event) = control.as_ref().and_then(|v| v.get("event")) {
                    if event.get() == "\"error\"" {
                        break;
                    }
                    continue;
                }
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
                if cache.ingest(&body, symbols, feed, now).is_err() {
                    break;
                }
                last_update = Instant::now();
                received = true;
            }
            Ok(Message::Ping(_)) => {
                if socket.flush().is_err() {
                    break;
                }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => (),
            Err(tungstenite::Error::Io(error))
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => break,
        }
    }
    received
}
