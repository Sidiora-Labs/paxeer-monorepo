use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use layerx_oracle_feeder::chainflow::{ChainflowConfig, FetchError, Ticker};
use layerx_oracle_feeder::stream::{newest_fresh, StreamCache, StreamConfig, StreamSource};
use serde_json::json;
use tungstenite::Message;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn feed() -> ChainflowConfig {
    ChainflowConfig {
        base_url: "https://feed.example".into(),
        api_key_env: "UNUSED".into(),
        timeout_ms: 100,
        max_quote_age_ms: 10_000,
    }
}

fn config(url: String) -> StreamConfig {
    StreamConfig {
        url,
        max_quote_age_ms: 1500,
        reconnect_backoff_ms: 20,
        reconnect_max_backoff_ms: 80,
        timeout_ms: 50,
    }
}

fn now() -> u64 {
    u64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis(),
    )
    .unwrap_or(u64::MAX)
}

fn frame(at: u64, sequence: u64, snapshot: bool) -> String {
    format!(
        r#"{{"topic":"USDT@index","snapshotId":"gateway-a","seq":{sequence},"snapshot":{snapshot},"data":{{"symbol":"INDEX_USDT_USD","index_price":0.999812345678901234,"mark_price":0.9999,"updated_at":{at}}}}}"#
    )
}

#[test]
fn snapshots_sequences_freshness_and_validation() {
    let cache = StreamCache::default();
    let symbols = vec!["USDT".into()];
    assert!(cache
        .ingest(&frame(1000, 1, false), &symbols, &feed(), 1000)
        .is_err());
    assert!(cache
        .ingest(&frame(1000, 1, true), &symbols, &feed(), 1000)
        .is_ok());
    assert_eq!(
        cache.fresh("USDT", 1100, 100).map(|q| q.index_price),
        Some("999812345678901234".into())
    );
    assert!(cache.fresh("USDT", 1101, 100).is_none());
    assert!(cache.fresh("USDT", 999, 100).is_none());
    assert!(cache
        .ingest(&frame(1010, 3, false), &symbols, &feed(), 1010)
        .is_err());
    assert!(cache.fresh("USDT", 1010, 100).is_none());
    assert!(cache
        .ingest(&frame(1010, 3, true), &symbols, &feed(), 1010)
        .is_ok());
    assert!(cache
        .ingest(
            &frame(1011, 4, false).replace("gateway-a", "gateway-b"),
            &symbols,
            &feed(),
            1011
        )
        .is_err());
    assert!(cache
        .ingest(
            &frame(1012, 1, true).replace("0.9999", "0"),
            &symbols,
            &feed(),
            1012
        )
        .is_err());
    assert!(cache
        .ingest(&frame(1013, 1, true), &symbols, &feed(), 1012)
        .is_err());
    assert!(cache
        .ingest(
            &frame(1012, 1, true).replace("USDT@index", "USDC@index"),
            &symbols,
            &feed(),
            1012
        )
        .is_err());
}

#[test]
fn newest_source_and_stale_stream_fallback() {
    let quote = |at: u64| Ticker {
        index_price: at.to_string(),
        mark_price: "1".into(),
        observed_at_ms: at,
    };
    assert_eq!(
        newest_fresh(Some(quote(1000)), Ok(quote(1001)), 1100, 100),
        Ok(quote(1001))
    );
    assert_eq!(
        newest_fresh(Some(quote(1001)), Ok(quote(1000)), 1100, 100),
        Ok(quote(1001))
    );
    assert_eq!(
        newest_fresh(Some(quote(999)), Ok(quote(1000)), 1100, 100),
        Ok(quote(1000))
    );
    assert_eq!(
        newest_fresh(Some(quote(1101)), Ok(quote(1000)), 1100, 100),
        Ok(quote(1000))
    );
    assert_eq!(
        newest_fresh(Some(quote(1000)), Err(FetchError::RateLimited), 1100, 100),
        Ok(quote(1000))
    );
    assert_eq!(
        newest_fresh(None, Ok(quote(999)), 1100, 100),
        Err(FetchError::Stale)
    );
    assert_eq!(
        newest_fresh(None, Err(FetchError::NoPrice), 1100, 100),
        Err(FetchError::NoPrice)
    );
}

#[test]
fn stream_transport_and_backoff_bounds() {
    let config = config("ws://127.0.0.1:1/ws".into());
    for (attempt, expected) in [(0, 20), (1, 40), (2, 80), (3, 80), (u32::MAX, 80)] {
        assert_eq!(
            config.reconnect_delay(attempt),
            Duration::from_millis(expected)
        );
    }
    assert!(config.validate().is_ok());
    for url in [
        "ws://feed.example/ws",
        "wss://key@feed.example/ws",
        "wss://feed.example/ws?key=secret",
        "https://feed.example/ws",
    ] {
        assert!(StreamConfig {
            url: url.into(),
            ..config.clone()
        }
        .validate()
        .is_err());
    }
    assert!(StreamConfig {
        reconnect_backoff_ms: 0,
        ..config
    }
    .validate()
    .is_err());
}

#[test]
fn loopback_stream_subscribes_reconnects_and_replaces_snapshot() -> TestResult {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let url = format!("ws://{}/ws", listener.local_addr()?);
    let (release_tx, release_rx) = mpsc::channel();
    let (sent_tx, sent_rx) = mpsc::channel();
    let server = thread::spawn(move || -> Result<(), String> {
        for connection in 0..2 {
            let deadline = Instant::now() + Duration::from_secs(5);
            let tcp = loop {
                match listener.accept() {
                    Ok((tcp, _)) => break tcp,
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(e) => return Err(e.to_string()),
                }
            };
            tcp.set_read_timeout(Some(Duration::from_secs(3)))
                .map_err(|e| e.to_string())?;
            let mut socket = tungstenite::accept(tcp).map_err(|e| e.to_string())?;
            let subscription = socket.read().map_err(|e| e.to_string())?;
            let value: serde_json::Value =
                serde_json::from_str(subscription.to_text().map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            if value != json!({"event":"subscribe","topic":"USDT@index"}) {
                return Err("wrong subscription".into());
            }
            let at = now();
            socket
                .send(Message::Text(frame(at, 1, true).into()))
                .map_err(|e| e.to_string())?;
            sent_tx.send((connection, at)).map_err(|e| e.to_string())?;
            release_rx
                .recv_timeout(Duration::from_secs(3))
                .map_err(|e| e.to_string())?;
            let _ = socket.close(None);
        }
        Ok(())
    });
    let source = StreamSource::start(config(url), feed(), vec!["USDT".into()])?;
    for connection in 0..2 {
        let (actual, at) = sent_rx.recv_timeout(Duration::from_secs(5))?;
        assert_eq!(actual, connection);
        let deadline = Instant::now() + Duration::from_secs(2);
        while source
            .cache
            .fresh("USDT", now(), 1500)
            .is_none_or(|q| q.observed_at_ms != at)
            && Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            source
                .cache
                .fresh("USDT", now(), 1500)
                .map(|q| q.index_price),
            Some("999812345678901234".into())
        );
        release_tx.send(())?;
    }
    drop(source);
    server.join().map_err(|_| "stream server panicked")??;
    Ok(())
}
