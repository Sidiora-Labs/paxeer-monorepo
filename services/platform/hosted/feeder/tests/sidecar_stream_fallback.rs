#[path = "../src/bin/price-sidecar/main.rs"]
pub mod sidecar;
pub use sidecar::{health, now_ms, round, Config, MarketConfig};

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::Duration;

use layerx_oracle_feeder::chainflow::ChainflowConfig;
use layerx_oracle_feeder::stream::{StreamConfig, StreamSource};
use layerx_oracle_feeder::Journal;
use zeroize::Zeroizing;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

#[path = "support/submission_peer.rs"]
mod submission_peer;

fn config(url: String) -> Config {
    Config {
        chain_id: "test-1".into(),
        validator: "22".repeat(20),
        feed_account: "33".repeat(20),
        gas_limit: 200_000,
        cadence_ms: 1000,
        max_pending_submissions: 1,
        max_committed_reads_in_flight: 6,
        pending_submission_block_limit: 10,
        retry_backoff_ms: 200,
        retry_max_attempts: 3,
        chainflow: ChainflowConfig {
            base_url: url,
            api_key_env: "UNUSED".into(),
            timeout_ms: 800,
            max_quote_age_ms: 10_000,
        },
        markets: vec![MarketConfig {
            market_id: 19,
            symbol: "USDT".into(),
        }],
    }
}

#[test]
fn round_selects_stream_then_falls_back_to_rest_and_builds_stable_observations() -> TestResult {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let config = config(format!("http://{}", listener.local_addr()?));
    let at = now_ms();
    let server = thread::spawn(move || -> Result<(), String> {
        for _ in 0..2 {
            let (mut socket, _) = listener.accept().map_err(|e| e.to_string())?;
            socket
                .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                .map_err(|e| e.to_string())?;
            let mut request = Vec::new();
            while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                let mut buffer = [0; 1024];
                let count = socket.read(&mut buffer).map_err(|e| e.to_string())?;
                if count == 0 {
                    return Err("request ended early".into());
                }
                request.extend_from_slice(&buffer[..count]);
            }
            if !request.starts_with(b"GET /api/markets/ticker/USDT ") {
                return Err("wrong poll route".into());
            }
            let body = format!(
                r#"{{"symbol":"INDEX_USDT_USD","index_price":0.9998,"mark_price":0.9999,"updated_at":{}}}"#,
                at - 10
            );
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    });
    // A closed local endpoint holds the reconnect worker while the cache receives controlled observations.
    let closed = TcpListener::bind("127.0.0.1:0")?;
    let url = format!("ws://{}/ws", closed.local_addr()?);
    let source = StreamSource::start(
        StreamConfig {
            url,
            max_quote_age_ms: 1500,
            reconnect_backoff_ms: 8000,
            reconnect_max_backoff_ms: 8000,
            timeout_ms: 50,
        },
        config.chainflow.clone(),
        vec!["USDT".into()],
    )?;
    thread::sleep(std::time::Duration::from_millis(100));
    let frame = |timestamp| {
        format!(
            r#"{{"topic":"USDT@index","snapshotId":"test","seq":1,"snapshot":true,"data":{{"symbol":"INDEX_USDT_USD","index_price":0.999812345678901234,"mark_price":0.9999,"updated_at":{timestamp}}}}}"#
        )
    };
    source
        .cache
        .ingest(&frame(at), &["USDT".into()], &config.chainflow, now_ms())
        .map_err(|e| format!("{e:?}"))?;
    let agent = layerx_oracle_feeder::feed_agent(None);
    let results = round::fetch_round(&config, &agent, "local-test-key", Some(&source));
    let mut sidecar = round::Sidecar::new(
        Zeroizing::new([1; 32]),
        [0x33; 20],
        [0x22; 20],
        Journal::default(),
    );
    let mut metrics = health::Metrics::default();
    let observations = sidecar
        .collect(&results, &mut metrics)
        .ok_or("no stream observation")?;
    assert_eq!(observations[0].market_id, 19);
    assert_eq!(observations[0].sequence, 1);
    assert_eq!(observations[0].index_price, "999812345678901234");
    assert_eq!(observations[0].mark_price, "999900000000000000");
    assert_eq!(observations[0].source_timestamp_ms, at);
    // Expire the source without changing the REST freshness window.
    let mut source = source;
    source.max_quote_age_ms = 1;
    let results = round::fetch_round(&config, &agent, "local-test-key", Some(&source));
    let observations = sidecar
        .collect(&results, &mut metrics)
        .ok_or("no fallback observation")?;
    assert_eq!(observations[0].index_price, "999800000000000000");
    assert_eq!(observations[0].sequence, 2);
    assert_eq!(observations[0].source_timestamp_ms, at - 10);
    drop(source);
    drop(closed);
    server.join().map_err(|_| "REST server panicked")??;
    Ok(())
}

fn read_request(socket: &mut TcpStream) -> TestResult<(String, Vec<u8>)> {
    socket.set_read_timeout(Some(Duration::from_secs(3)))?;
    let mut request = Vec::new();
    let header_end = loop {
        if let Some(end) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            break end + 4;
        }
        let mut buffer = [0; 4096];
        let count = socket.read(&mut buffer)?;
        if count == 0 {
            return Err("request ended before headers".into());
        }
        request.extend_from_slice(&buffer[..count]);
    };
    let header = String::from_utf8(request[..header_end].to_vec())?;
    let length = header
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .map(|(_, value)| value.trim().parse::<usize>())
        .transpose()?
        .unwrap_or(0);
    while request.len() - header_end < length {
        let mut buffer = [0; 4096];
        let count = socket.read(&mut buffer)?;
        if count == 0 {
            return Err("request ended before body".into());
        }
        request.extend_from_slice(&buffer[..count]);
    }
    Ok((header, request[header_end..].to_vec()))
}

fn respond(socket: &mut TcpStream, body: &str) -> TestResult {
    write!(
        socket,
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    Ok(())
}

#[test]
fn round_polls_during_submission_account_read_after_reconciliation() -> TestResult {
    let peer = submission_peer::Peer::new();
    peer.state.lock().unwrap().fate = submission_peer::Fate::Committed {
        code: 0,
        height: 840,
    };
    let mut config = submission_peer::config(&peer);
    let dir = submission_peer::StateDir::new();
    let metrics = Mutex::new(health::Metrics::default());
    let mut sidecar = submission_peer::start(&config, &peer, &dir);
    submission_peer::submit(&config, &peer, &dir, &mut sidecar, &metrics);

    let feed = TcpListener::bind("127.0.0.1:0")?;
    config.chainflow.base_url = format!("http://{}", feed.local_addr()?);
    let consensus = TcpListener::bind("127.0.0.1:0")?;
    let consensus_url = format!("http://{}", consensus.local_addr()?);
    let (account_tx, account_rx) = mpsc::channel();
    let (poll_tx, poll_rx) = mpsc::channel();
    let upstream = peer.url.clone();
    let rpc_server = thread::spawn(move || -> Result<(), String> {
        let agent = submission_peer::agent();
        for expected in ["tx", "abci_query", "broadcast_tx_sync"] {
            let (mut socket, _) = consensus.accept().map_err(|e| e.to_string())?;
            let (_, body) = read_request(&mut socket).map_err(|e| e.to_string())?;
            let request: serde_json::Value =
                serde_json::from_slice(&body).map_err(|e| e.to_string())?;
            if request["method"] != expected {
                return Err(format!("expected {expected}, got {}", request["method"]));
            }
            if expected == "abci_query" {
                account_tx.send(()).map_err(|e| e.to_string())?;
                // The quote request and account read must overlap after reconciliation.
                poll_rx
                    .recv_timeout(Duration::from_secs(3))
                    .map_err(|e| e.to_string())?;
            }
            let body = agent
                .post(&upstream)
                .send_json(&request)
                .and_then(|mut response| response.body_mut().read_to_string())
                .map_err(|e| e.to_string())?;
            respond(&mut socket, &body).map_err(|e| e.to_string())?;
        }
        Ok(())
    });
    let feed_server = thread::spawn(move || -> Result<(), String> {
        let (mut socket, _) = feed.accept().map_err(|e| e.to_string())?;
        let (header, _) = read_request(&mut socket).map_err(|e| e.to_string())?;
        if !header.starts_with("GET /api/markets/ticker/BTC ") {
            return Err("wrong ticker request".into());
        }
        account_rx
            .recv_timeout(Duration::from_secs(3))
            .map_err(|e| e.to_string())?;
        poll_tx.send(()).map_err(|e| e.to_string())?;
        let body = format!(
            r#"{{"symbol":"PERP_BTC_USDC","index_price":65000.5,"mark_price":65010,"updated_at":{}}}"#,
            now_ms()
        );
        respond(&mut socket, &body).map_err(|e| e.to_string())
    });
    let agent = submission_peer::agent();
    let rpc = round::Rpc::new(agent.clone(), consensus_url, peer.url.clone())?;
    round::run_round(
        &config,
        &agent,
        "fixture-credential",
        &rpc,
        &mut sidecar,
        &metrics,
        &dir.0,
    )?;
    feed_server.join().map_err(|_| "feed server panicked")??;
    rpc_server.join().map_err(|_| "RPC server panicked")??;
    let state = peer.state.lock().unwrap();
    assert_eq!(state.txs.len(), 2);
    assert_eq!(state.observation_sequence, 2);
    assert_eq!(sidecar.pending_count(), 1);
    assert_eq!(
        submission_peer::tx_observation_sequences(&state.txs[1]),
        vec![(0, 2)]
    );
    Ok(())
}
