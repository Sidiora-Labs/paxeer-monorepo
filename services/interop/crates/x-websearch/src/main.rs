use std::collections::BTreeMap;
use std::ffi::OsString;
use std::net::ToSocketAddrs as _;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use signal_hook::consts::{SIGINT, SIGTERM};
use signal_hook::iterator::{Handle, Signals};
use x_websearch::attest::{self, Attestor, SignatureExchange};
use x_websearch::content::{self, ContentStore};
use x_websearch::crawl::{CrawlBudget, CrawlReport, Crawler, StopSignal};
use x_websearch::fetch::Fetcher;
use x_websearch::index::WebIndex;
use x_websearch::payment::{
    system_clock, PaymentGate, PaymentResolution, PAYMENT_RESOLUTION_INTERVAL,
};
use x_websearch::program::{self, ProgramAttestor, ProgramExchange, ProgramRelay, Step};

#[derive(Clone, Copy, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum DependencyState {
    Starting,
    Ready,
    Unavailable,
    Stale,
}

#[derive(Clone, Serialize)]
struct DependencyReadiness {
    dependency: &'static str,
    state: DependencyState,
    critical: bool,
    last_success_unix_ms: Option<u64>,
}

#[derive(Clone, Serialize)]
struct RoleReadiness {
    role: &'static str,
    state: DependencyState,
    dependencies: Vec<DependencyReadiness>,
    freshness_budget_ms: u64,
    first_use_deadline_unix_ms: u64,
}

#[derive(Default)]
struct WatchLag {
    head: u64,
    next_block: Option<u64>,
    blocks_behind: Option<u64>,
    blocks_skipped: u64,
    last_good_poll: Option<Instant>,
    last_answer: Option<(u64, u64)>,
}

impl WatchLag {
    fn snapshot(&self) -> serde_json::Value {
        serde_json::json!({
            "role": "evm_attestor",
            "head": self.head,
            "next_block": self.next_block,
            "blocks_behind": self.blocks_behind,
            "blocks_skipped": self.blocks_skipped,
            "seconds_since_last_good_poll": self.last_good_poll.map(|time| time.elapsed().as_secs()),
            "last_answered_request_id": self.last_answer.map(|(id, _)| id),
            "last_answered_at_unix_ms": self.last_answer.map(|(_, time)| time),
        })
    }
}

#[derive(Clone, Serialize)]
struct PeerCheck {
    // Configuration order, starting at one. Never expose an endpoint or response.
    peer: usize,
    result: &'static str,
}

struct Readiness {
    peers: Mutex<Vec<PeerCheck>>,
    roles: Mutex<BTreeMap<&'static str, RoleReadiness>>,
    payment: Mutex<PaymentResolution>,
    network_id: u32,
    relay_lag: Mutex<Option<serde_json::Value>>,
    watch_lag: Option<Mutex<WatchLag>>,
    submitter: Option<[u8; 20]>,
    balance_wei: Mutex<Option<u128>>,
}

impl Readiness {
    fn new(network_id: u32, evm: bool, program: bool) -> Self {
        let mut roles = BTreeMap::new();
        let mut add = |role, names: &[&'static str], budget| {
            roles.insert(
                role,
                RoleReadiness {
                    role,
                    state: DependencyState::Starting,
                    dependencies: names
                        .iter()
                        .map(|dependency| DependencyReadiness {
                            dependency,
                            state: DependencyState::Starting,
                            critical: true,
                            last_success_unix_ms: None,
                        })
                        .collect(),
                    freshness_budget_ms: budget,
                    first_use_deadline_unix_ms: now_ms().saturating_add(budget),
                },
            );
        };
        add(
            "paid_delivery",
            &[
                "index",
                "content_storage",
                "payment_journal",
                "settlement_authority",
            ],
            60_000,
        );
        if evm {
            add(
                "evm_attestor",
                &[
                    "evm_chain",
                    "registered_peer_quorum",
                    "attestor_progress",
                    "attestation_journal",
                ],
                60_000,
            );
        }
        if program {
            add(
                "program_relay",
                &[
                    "evm_chain",
                    "registered_peer_quorum",
                    "relay_progress",
                    "program_journal",
                ],
                60_000,
            );
        }
        Self {
            roles: Mutex::new(roles),
            peers: Mutex::default(),
            payment: Mutex::new(PaymentResolution {
                state: "unresolved",
                reason: Some("receiver identity has not been resolved".to_owned()),
                payable_assets: Vec::new(),
                withheld_assets: Vec::new(),
            }),
            network_id,
            relay_lag: Mutex::new(None),
            watch_lag: evm.then(Mutex::default),
            submitter: None,
            balance_wei: Mutex::new(None),
        }
    }

    fn update(&self, role: &str, dependency: &str, usable: bool) {
        if let Ok(mut roles) = self.roles.lock() {
            if let Some(row) = roles.get_mut(role).and_then(|row| {
                row.dependencies
                    .iter_mut()
                    .find(|row| row.dependency == dependency)
            }) {
                row.state = if usable {
                    DependencyState::Ready
                } else {
                    DependencyState::Unavailable
                };
                if usable {
                    row.last_success_unix_ms = Some(now_ms());
                }
            }
        }
    }

    fn set_payment(&self, payment: PaymentResolution) {
        if let Ok(mut current) = self.payment.lock() {
            *current = payment;
        }
    }

    fn snapshot(&self) -> (bool, serde_json::Value) {
        let now = now_ms();
        let Ok(roles) = self.roles.lock() else {
            return (false, serde_json::json!({"error":"readiness_unavailable"}));
        };
        let mut roles: Vec<_> = roles.values().cloned().collect();
        for role in &mut roles {
            for dependency in &mut role.dependencies {
                if dependency.state == DependencyState::Ready
                    && !dependency.last_success_unix_ms.is_some_and(|last| {
                        now >= last && now.saturating_sub(last) <= role.freshness_budget_ms
                    })
                {
                    dependency.state = DependencyState::Stale;
                } else if dependency.state == DependencyState::Starting
                    && now > role.first_use_deadline_unix_ms
                {
                    dependency.state = DependencyState::Unavailable;
                }
            }
            role.state = if role
                .dependencies
                .iter()
                .all(|row| row.state == DependencyState::Ready)
            {
                DependencyState::Ready
            } else if role
                .dependencies
                .iter()
                .any(|row| row.state == DependencyState::Unavailable)
            {
                DependencyState::Unavailable
            } else if role
                .dependencies
                .iter()
                .any(|row| row.state == DependencyState::Stale)
            {
                DependencyState::Stale
            } else {
                DependencyState::Starting
            };
        }
        let ready =
            !roles.is_empty() && roles.iter().all(|row| row.state == DependencyState::Ready);
        let payment = self
            .payment
            .lock()
            .map(|payment| serde_json::json!(*payment))
            .unwrap_or_else(
                |_| serde_json::json!({"state":"unresolved","reason":"readiness_unavailable"}),
            );
        let mut answer = serde_json::json!({"version":1,"ready":ready,"roles":roles,"payment":payment,"checked_at_unix_ms":now,"network_id":self.network_id,"protocol_version":x_websearch::payment::PROTOCOL_VERSION});
        if let Some(lag) = self.relay_lag.lock().ok().and_then(|lag| lag.clone()) {
            answer["relay_lag"] = lag;
        }
        if let Some(lag) = self.watch_lag.as_ref().and_then(|lag| lag.lock().ok()) {
            answer["watch_lag"] = lag.snapshot();
        }
        if let Ok(peers) = self.peers.lock() {
            answer["peer_checks"] = serde_json::json!(&*peers);
        }
        answer["source_revision"] = serde_json::json!(option_env!("PAXEER_X_SOURCE_REVISION"));
        if let Some(address) = self.submitter {
            let balance = self.balance_wei.lock().ok().and_then(|value| *value);
            answer["submitter"] = serde_json::json!({
                "address": x_websearch::watch::hex0x(&address),
                "balance_wei": balance.map(|value| value.to_string()),
            });
        }
        (ready, answer)
    }
}

struct ReadinessProbe {
    config: Config,
    readiness: Arc<Readiness>,
    gate: Arc<PaymentGate>,
    index: Arc<WebIndex>,
    store: Arc<ContentStore>,
    signer: Option<[u8; 20]>,
    payment_next_attempt: Mutex<Instant>,
    payment_reason: Mutex<Option<String>>,
}

fn directory_usable(path: &std::path::Path) -> bool {
    std::fs::metadata(path).is_ok_and(|row| row.is_dir() && !row.permissions().readonly())
        && std::fs::read_dir(path).is_ok()
        && std::fs::File::open(path)
            .and_then(|file| file.sync_all())
            .is_ok()
}

fn verify_peer(
    value: &serde_json::Value,
    network_id: u32,
    set: &attest::AttestorSet,
    nonce: [u8; 32],
    now: u64,
) -> Result<[u8; 20], &'static str> {
    if value["peer_exchange_usable"].as_bool() != Some(true) {
        return Err("not_usable");
    }
    let signer = value["attestor_signer"]
        .as_str()
        .and_then(x_websearch::payment::unhex)
        .and_then(|bytes| <[u8; 20]>::try_from(bytes).ok())
        .ok_or("malformed_signer")?;
    if !set.contains(&signer) {
        return Err("not_in_set");
    }
    let proof = &value["peer_readiness"];
    if proof["nonce"] != x_websearch::payment::hex(&nonce) {
        return Err("nonce");
    }
    if proof["network_id"].as_u64() != Some(u64::from(network_id)) {
        return Err("network");
    }
    let checked = proof["checked_at_unix_ms"].as_u64().ok_or("stamp")?;
    // Allow small clock skew while keeping the existing age limit.
    if checked.saturating_sub(now) > 5_000 || now.saturating_sub(checked) > 60_000 {
        return Err("stamp");
    }
    let signature = proof["signature"]
        .as_str()
        .and_then(x_websearch::payment::unhex)
        .and_then(|bytes| <[u8; 65]>::try_from(bytes).ok())
        .ok_or("signature")?;
    let digest = peer_readiness_digest(network_id, signer, nonce, true, checked);
    if attest::recover_signer(&digest, &signature).ok() != Some(signer) {
        return Err("signature");
    }
    Ok(signer)
}

fn peer_quorum_usable(
    config: &Config,
    network_id: u32,
    set: Option<&attest::AttestorSet>,
    signer: [u8; 20],
) -> (bool, Vec<PeerCheck>) {
    use x_websearch::fetch::{HttpClient, Url};
    let blocked = |result: &'static str| {
        let checks = (1..=config.peers.len()).map(|peer| PeerCheck { peer, result }).collect();
        (false, checks)
    };
    let Some(set) = set else {
        return blocked("set_unavailable");
    };
    if set.threshold == 0 || set.threshold as usize > set.signers.len() {
        return blocked("invalid_threshold");
    }
    if !set.contains(&signer) {
        return blocked("local_not_in_set");
    }
    let Ok(client) = HttpClient::new(Duration::from_secs(2)) else {
        return blocked("unreachable");
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut reachable = std::collections::BTreeSet::from([signer]);
    let probe = |peer: &str| {
        if Instant::now() >= deadline {
            return Err("deadline");
        }
        let mut url = Url::parse(peer).map_err(|_| "unreachable")?;
        let nonce = x_websearch::watch::keccak(
            &[
                b"LayerX/xweb/readiness-nonce/v1\0".as_slice(),
                &now_ms().to_be_bytes(),
                &signer,
            ]
            .concat(),
        );
        url.target = format!(
            "{}/health?readiness_nonce={}",
            url.target.trim_end_matches('/'),
            x_websearch::payment::hex(&nonce)
        );
        let address = (url.bare_host(), url.port)
            .to_socket_addrs()
            .map_err(|_| "unreachable")?
            .next()
            .ok_or("unreachable")?;
        let response = client.get(&url, address, deadline, 65_536, &[])
            .map_err(|_| "unreachable")?;
        if response.status != 200 {
            return Err("not_usable");
        }
        let value = serde_json::from_slice(&response.body).map_err(|_| "malformed")?;
        verify_peer(&value, network_id, set, nonce, now_ms())
    };
    let mut checks = Vec::with_capacity(config.peers.len());
    for (index, peer) in config.peers.iter().enumerate() {
        let result = match probe(peer) {
            Ok(address) if reachable.insert(address) => "counted",
            Ok(_) => "duplicate",
            Err(reason) => reason,
        };
        checks.push(PeerCheck { peer: index + 1, result });
    }
    (reachable.len() >= set.threshold as usize, checks)
}

fn peer_readiness_digest(
    network: u32,
    signer: [u8; 20],
    nonce: [u8; 32],
    usable: bool,
    checked: u64,
) -> [u8; 32] {
    x_websearch::watch::keccak(
        &[
            b"LayerX/xweb/readiness/v1\0".as_slice(),
            &network.to_be_bytes(),
            &signer,
            &nonce,
            &[u8::from(usable)],
            &checked.to_be_bytes(),
        ]
        .concat(),
    )
}

impl ReadinessProbe {
    fn check(&self) {
        let attempt = self
            .payment_next_attempt
            .lock()
            .map(|mut next| {
                if Instant::now() >= *next {
                    *next = Instant::now() + PAYMENT_RESOLUTION_INTERVAL;
                    true
                } else {
                    false
                }
            })
            .unwrap_or(false);
        if attempt {
            let reason = self.gate.resolve_receiver().err();
            self.readiness
                .set_payment(self.gate.payment_resolution(reason.clone()));
            if let Ok(mut current) = self.payment_reason.lock() {
                *current = reason;
            }
        }
        self.readiness.update(
            "paid_delivery",
            "index",
            directory_usable(self.index.directory())
                && self.index.num_docs() > 0
                && search::search(&self.index, "readiness").is_ok(),
        );
        self.readiness.update(
            "paid_delivery",
            "content_storage",
            directory_usable(self.store.directory()),
        );
        self.readiness.update(
            "paid_delivery",
            "payment_journal",
            directory_usable(&self.config.data_dir.join("payments"))
                && self.gate.recover_pending_deliveries().is_ok(),
        );
        self.readiness.update(
            "paid_delivery",
            "settlement_authority",
            self.gate.settlement_usable(),
        );
        if let Some(signer) = self.signer {
            let rpc = EvmRpc::new(&self.config.evm.endpoint);
            let chain = rpc.as_ref().is_ok_and(|rpc| {
                rpc.quantity("eth_chainId", &serde_json::json!([])).ok()
                    == Some(u128::from(self.config.evm.chain_id))
                    && rpc.block_number().is_ok()
            });
            if let Some(address) = self.readiness.submitter {
                let balance = rpc.as_ref().ok().filter(|_| chain).and_then(|rpc| {
                    rpc.quantity(
                        "eth_getBalance",
                        &serde_json::json!([x_websearch::watch::hex0x(&address), "latest"]),
                    )
                    .ok()
                });
                if let Ok(mut value) = self.readiness.balance_wei.lock() {
                    *value = balance;
                }
            }
            let set = rpc.as_ref().ok().and_then(|rpc| submit::attestor_set(rpc).ok());
            let (quorum, checks) = peer_quorum_usable(
                &self.config, self.readiness.network_id, set.as_ref(), signer,
            );
            if let Ok(mut peers) = self.readiness.peers.lock() {
                *peers = checks;
            }
            for role in ["evm_attestor", "program_relay"] {
                self.readiness.update(role, "evm_chain", chain);
                self.readiness
                    .update(role, "registered_peer_quorum", quorum);
            }
            self.readiness.update(
                "evm_attestor",
                "attestation_journal",
                directory_usable(&self.config.data_dir.join("attest"))
                    && directory_usable(&self.config.data_dir.join("watch")),
            );
        }
        if self.signer.is_some() {
            self.readiness.update(
                "program_relay",
                "program_journal",
                directory_usable(&self.config.data_dir.join("program-watch"))
                    && directory_usable(&self.config.data_dir.join("program-attest"))
                    && directory_usable(&self.config.data_dir.join("program-submit")),
            );
        }
    }
}
use x_websearch::server::Stopper;
use x_websearch::submit::{self, Outcome, Submitter};
use x_websearch::watch::{
    kernel_network_id, Canonical, EvmRpc, RequestWatcher, WatchOwnership, WebRequest, WorkStage,
};
use x_websearch::{search, Config, KeyFiles, Keys, Limits, RouteTable, Server};

/// How long after the start of one attestation round the next one starts.
const ATTEST_INTERVAL: Duration = Duration::from_secs(2);

/// The attestor's loops: the request watcher, the attestor, the signature
/// exchange and, with a submitter key, the fulfil submitter.
struct Pipeline {
    rpc: EvmRpc,
    watcher: RequestWatcher,
    attestor: Attestor,
    exchange: Arc<SignatureExchange>,
    submitter: Option<Submitter>,
    last_answer: Option<(u64, u64)>,
}

fn config_path(arguments: impl IntoIterator<Item = OsString>) -> Option<PathBuf> {
    let mut arguments = arguments.into_iter();
    let flag = arguments.next()?;
    let path = arguments.next()?;
    (flag == "--config" && !path.is_empty() && arguments.next().is_none())
        .then(|| PathBuf::from(path))
}

enum CommandMode {
    Serve,
    ReceiverStatus,
    BindReceiver(PathBuf),
}

fn invocation(arguments: impl IntoIterator<Item = OsString>) -> Option<(PathBuf, CommandMode)> {
    let arguments: Vec<_> = arguments.into_iter().collect();
    let path = config_path(arguments.get(..2)?.iter().cloned())?;
    let command = match &arguments[2..] {
        [] => CommandMode::Serve,
        [command] if command == "receiver-status" => CommandMode::ReceiverStatus,
        [command, option, path]
            if command == "bind-receiver"
                && option == "--identity-key-file"
                && !path.is_empty() =>
        {
            CommandMode::BindReceiver(PathBuf::from(path))
        }
        _ => return None,
    };
    Some((path, command))
}

/// The program relay and what it runs beside: the EVM endpoint it reads the
/// registered attestor set from and the time between its steps.
struct RelayParts {
    relay: ProgramRelay,
    rpc: EvmRpc,
    interval: Duration,
    confirmations: u64,
}

/// What the configuration and the keys assemble into: the routes, the
/// crawler, the index it writes, the attestor's loops and the program relay.
struct Assembled {
    routes: RouteTable,
    crawler: Crawler,
    index: Arc<WebIndex>,
    pipeline: Option<Pipeline>,
    relay: Option<RelayParts>,
    probe: ReadinessProbe,
}

fn register_status_routes(
    routes: &mut RouteTable,
    readiness: &Arc<Readiness>,
    network_id: u32,
    keys: &Keys,
    pipeline_enabled: bool,
    relay_enabled: bool,
) -> Result<(), String> {
    let eligibility = Arc::clone(readiness);
    routes
        .set_serving_eligibility(move || eligibility.snapshot().0)
        .map_err(|error| format!("readiness eligibility: {error}"))?;
    let ready_view = Arc::clone(readiness);
    routes
        .set_readiness(move |_| {
            let (ready, body) = ready_view.snapshot();
            x_websearch::server::Response::json(
                if ready { 200 } else { 503 },
                body.to_string().into_bytes(),
            )
        })
        .map_err(|error| format!("readiness route: {error}"))?;
    let mut health = serde_json::json!({
        "status": "ok",
        "live": true,
        "readiness_scope": "process-liveness",
        "upstream_payment_verified": false,
        "network_id": network_id,
        "wire_version": x_websearch::payment::PROTOCOL_VERSION.to_string(),
        "protocol_version": x_websearch::payment::PROTOCOL_VERSION,
        "source_revision": option_env!("PAXEER_X_SOURCE_REVISION"),
        "evm_attestation_enabled": pipeline_enabled,
        "program_attestation_enabled": relay_enabled
    });
    let attestor_key = keys.attestor().cloned();
    let signer = attestor_key.as_ref().map(attest::signer_address);
    health["attestor_signer"] = signer.map_or(serde_json::Value::Null, |signer| {
        serde_json::json!(x_websearch::payment::hex(&signer))
    });
    let health_view = Arc::clone(readiness);
    let network = network_id;
    routes
        .set_health(move |request| {
            let mut body = health.clone();
            let (_, view) = health_view.snapshot();
            let usable = view["roles"].as_array().is_some_and(|roles| roles.iter().any(|role| {
                role["role"] == "evm_attestor" && role["dependencies"].as_array().is_some_and(|dependencies| dependencies.iter()
                    .filter(|row| row["dependency"] != "registered_peer_quorum").all(|row| row["state"] == "ready"))
            }));
            body["peer_exchange_usable"] = serde_json::json!(usable);
            if let (Some(key), Some(signer), Ok(Some(nonce))) = (&attestor_key, signer, request.query_param("readiness_nonce")) {
                if let Some(nonce) = x_websearch::payment::unhex(&nonce).and_then(|bytes| <[u8;32]>::try_from(bytes).ok()) {
                    let checked = now_ms();
                    let digest = peer_readiness_digest(network, signer, nonce, usable, checked);
                    if let Ok(signature) = attest::sign_digest(key, &digest) {
                        body["peer_readiness"] = serde_json::json!({"nonce":x_websearch::payment::hex(&nonce),"checked_at_unix_ms":checked,"network_id":network,"signature":x_websearch::payment::hex(&signature)});
                    }
                }
            }
            x_websearch::server::Response::json(200, body.to_string().into_bytes())
        })
        .map_err(|error| format!("health route: {error}"))?;
    Ok(())
}

/// The routes and the crawler built from the configuration and the keys.
/// Every refusal names the configuration field or key it concerns.
fn assemble(config: &Config, keys: &Keys) -> Result<Assembled, String> {
    let rpc =
        EvmRpc::new(&config.evm.endpoint).map_err(|error| format!("evm.endpoint: {error}"))?;
    let network_id =
        kernel_network_id(&rpc).map_err(|error| format!("kernel_network_id: {error}"))?;
    if network_id == 0 {
        return Err("kernel_network_id: the chain returned zero".to_owned());
    }
    if let Some(configured) = config.kernel_network_id {
        if configured != network_id {
            return Err(format!(
                "kernel_network_id: configured {configured} differs from chain {network_id}"
            ));
        }
    }
    let conformance = x_websearch::conformance_suite()
        .map_err(|error| format!("payment conformance suite: {error}"))?;
    let gate = Arc::new(
        PaymentGate::new_with_network_id(
            config,
            network_id,
            keys.receiver(),
            conformance,
            system_clock,
        )
        .map_err(|error| format!("assets, gateway or data_dir: {error}"))?,
    );
    let initial_payment_reason = gate.resolve_receiver().err();
    if initial_payment_reason.is_none() {
        gate.recover_pending_deliveries()
            .map_err(|error| format!("payment delivery recovery in data_dir: {error}"))?;
    }
    let store = Arc::new(
        ContentStore::open(&config.data_dir, &config.peers)
            .map_err(|error| format!("peers or data_dir: {error}"))?,
    );
    let index =
        Arc::new(WebIndex::open(&config.data_dir).map_err(|error| format!("data_dir: {error}"))?);
    let fetcher = Arc::new(Fetcher::new(config.fetch).map_err(|error| format!("fetch: {error}"))?);
    let crawler = Crawler::new(
        CrawlBudget::from_config(&config.crawl),
        Arc::clone(&fetcher),
        Arc::clone(&index),
    )
    .map_err(|error| format!("crawl: {error}"))?;
    let mut routes = RouteTable::new();
    search::register(&mut routes, &gate, &index, &store)
        .map_err(|error| format!("route /search: {error}"))?;
    content::register(&mut routes, &gate, &fetcher, &store)
        .map_err(|error| format!("route /fetch or /content: {error}"))?;
    let pipeline = pipeline(config, keys, &mut routes, &fetcher, &index, &store)?;
    let relay = relay(
        config,
        network_id,
        keys,
        &mut routes,
        &fetcher,
        &index,
        &store,
    )?;
    let mut readiness = Readiness::new(network_id, pipeline.is_some(), relay.is_some());
    readiness.submitter = pipeline
        .as_ref()
        .and_then(|pipeline| pipeline.submitter.as_ref())
        .map(Submitter::address);
    let readiness = Arc::new(readiness);
    readiness.set_payment(gate.payment_resolution(initial_payment_reason.clone()));
    register_status_routes(
        &mut routes,
        &readiness,
        network_id,
        keys,
        pipeline.is_some(),
        relay.is_some(),
    )?;
    let signer = keys.attestor().map(attest::signer_address);
    Ok(Assembled {
        routes,
        crawler,
        index: Arc::clone(&index),
        pipeline,
        relay,
        probe: ReadinessProbe {
            config: config.clone(),
            readiness,
            gate,
            index: Arc::clone(&index),
            store,
            signer,
            payment_next_attempt: Mutex::new(Instant::now() + PAYMENT_RESOLUTION_INTERVAL),
            payment_reason: Mutex::new(initial_payment_reason),
        },
    })
}

fn relay(
    config: &Config,
    network_id: u32,
    keys: &Keys,
    routes: &mut RouteTable,
    fetcher: &Arc<Fetcher>,
    index: &Arc<WebIndex>,
    store: &Arc<ContentStore>,
) -> Result<Option<RelayParts>, String> {
    let Some(attestor_key) = keys.attestor() else {
        return Ok(None);
    };
    let rpc =
        EvmRpc::new(&config.evm.endpoint).map_err(|error| format!("evm.endpoint: {error}"))?;
    let watcher = RequestWatcher::open(
        rpc.clone(),
        config.evm.confirmations,
        &config.data_dir.join("program-watch"),
        None,
    )
    .map_err(|error| format!("program watcher: {error}"))?
    .with_chain_id(config.evm.chain_id)
    .map_err(|error| format!("evm.chain_id: {error}"))?
    .with_ownership(WatchOwnership::Program)
    .map_err(|error| format!("watch ownership: {error}"))?;
    let exchange = Arc::new(
        ProgramExchange::open(&config.data_dir.join("program-attest"), &config.peers)
            .map_err(|error| format!("peers or data_dir: {error}"))?,
    );
    exchange
        .bind_chain(
            config.evm.chain_id,
            network_id,
            attest::signer_address(attestor_key),
        )
        .map_err(|error| format!("program exchange identity: {error}"))?;
    program::register(routes, &exchange)
        .map_err(|error| format!("route /program-attestations: {error}"))?;
    let attestor = ProgramAttestor::new(
        attestor_key.clone(),
        network_id,
        Arc::clone(fetcher),
        Arc::clone(index),
        Arc::clone(store),
    );
    let submitter_key = keys.submitter().ok_or_else(|| {
        format!(
            "program relay needs {}",
            x_websearch::keys::SUBMITTER_KEY_FILE
        )
    })?;
    let submitter = Submitter::open(
        rpc.clone(),
        submitter_key.clone(),
        config.evm.chain_id,
        &config.data_dir.join("program-submit"),
    )
    .map_err(|error| format!("program submitter: {error}"))?
    .with_confirmations(u64::from(config.evm.confirmations));
    let relay = ProgramRelay {
        watcher,
        attestor,
        exchange,
        set: attest::AttestorSet::default(),
        submitter,
    };
    Ok(Some(RelayParts {
        relay,
        rpc,
        interval: ATTEST_INTERVAL,
        confirmations: u64::from(config.evm.confirmations),
    }))
}

/// The attestor's loops when an attestor key is present, with the
/// signature-exchange route registered; none without one.
fn pipeline(
    config: &Config,
    keys: &Keys,
    routes: &mut RouteTable,
    fetcher: &Arc<Fetcher>,
    index: &Arc<WebIndex>,
    store: &Arc<ContentStore>,
) -> Result<Option<Pipeline>, String> {
    let Some(attestor_key) = keys.attestor() else {
        return Ok(None);
    };
    let rpc =
        EvmRpc::new(&config.evm.endpoint).map_err(|error| format!("evm.endpoint: {error}"))?;
    let watcher = RequestWatcher::open(
        rpc.clone(),
        config.evm.confirmations,
        &config.data_dir.join("watch"),
        None,
    )
    .map_err(|error| format!("data_dir: {error}"))?
    .with_chain_id(config.evm.chain_id)
    .map_err(|error| format!("evm.chain_id: {error}"))?
    .with_ownership(WatchOwnership::Ordinary)
    .map_err(|error| format!("watch ownership: {error}"))?;
    let exchange = Arc::new(
        SignatureExchange::open(&config.data_dir.join("attest"), &config.peers)
            .map_err(|error| format!("peers or data_dir: {error}"))?,
    );
    attest::register(routes, &exchange).map_err(|error| format!("route /attestations: {error}"))?;
    let attestor = Attestor::new(
        attestor_key.clone(),
        config.evm.chain_id,
        Arc::clone(fetcher),
        Arc::clone(index),
        Arc::clone(store),
    );
    let submitter = keys
        .submitter()
        .map(|key| {
            Submitter::open(
                rpc.clone(),
                key.clone(),
                config.evm.chain_id,
                &config.data_dir.join("submit"),
            )
            .map(|submitter| submitter.with_confirmations(u64::from(config.evm.confirmations)))
        })
        .transpose()
        .map_err(|error| format!("data_dir: {error}"))?;
    Ok(Some(Pipeline {
        last_answer: None,
        rpc,
        watcher,
        attestor,
        exchange,
        submitter,
    }))
}

fn resume_submission(pipeline: &mut Pipeline, request_id: u64) -> bool {
    if let Some(submitter) = &pipeline.submitter {
        match submitter.journal().load(request_id) {
            Ok(Some(row)) => {
                if row.state == submit::JournalState::Signed {
                    if let Err(error) = pipeline.watcher.transition(request_id, WorkStage::Signed) {
                        eprintln!("x-websearch request {request_id}: {error}");
                        return true;
                    }
                }
                match submitter.resume_request(request_id) {
                    Ok(Some(outcome)) if outcome.completed() => {
                        retire_closed(pipeline, request_id);
                        return true;
                    }
                    Ok(Some(Outcome::Reverted)) => {}
                    Ok(_) => return true,
                    Err(error) => {
                        let _ = pipeline.watcher.fail(request_id, false, &error.to_string());
                        eprintln!("x-websearch restored submission {request_id}: {error}");
                        return true;
                    }
                }
                if row.state != submit::JournalState::Signed {
                    return true;
                }
                if submitter
                    .journal()
                    .load(request_id)
                    .ok()
                    .flatten()
                    .is_some()
                {
                    return true;
                }
            }
            Ok(None) => {}
            Err(error) => {
                eprintln!("x-websearch submission journal {request_id}: {error}");
                return true;
            }
        }
    }
    false
}

fn attest_new_request(pipeline: &mut Pipeline, request: &WebRequest, head: u64) {
    let request_id = request.request_id;
    if request.timeout_height < head {
        retire_closed(pipeline, request_id);
        return;
    }
    if !pipeline.watcher.eligible(request_id) || !still_canonical(pipeline, request) {
        return;
    }
    match submit::request_status_at_depth(
        &pipeline.rpc,
        request_id,
        pipeline.watcher.confirmations(),
    ) {
        Ok(status) if status != submit::STATUS_PENDING => {
            retire_closed(pipeline, request_id);
            return;
        }
        Ok(_) => {}
        Err(error) => {
            eprintln!("x-websearch request {request_id} final status: {error}");
            return;
        }
    }
    if resume_submission(pipeline, request_id) {
        return;
    }
    if let Some(answer) = pipeline.exchange.answer(request_id) {
        if !pipeline.attestor.binds(request, &answer)
            && pipeline
                .watcher
                .fail(request_id, true, "retained attestation request binding")
                .is_ok()
        {
            pipeline.exchange.forget(request_id);
        }
        return;
    }
    if let Err(error) = pipeline
        .watcher
        .transition(request_id, WorkStage::Attesting)
    {
        eprintln!("x-websearch request {request_id}: {error}");
        return;
    }
    match pipeline.attestor.attest(request) {
        Ok(answer) => {
            if pipeline.exchange.record(answer) {
                if let Err(error) = pipeline.watcher.transition(request_id, WorkStage::Attested) {
                    eprintln!("x-websearch request {request_id}: {error}");
                }
            } else if let Err(error) =
                pipeline
                    .watcher
                    .fail(request_id, false, "attestation persistence failed")
            {
                eprintln!("x-websearch request {request_id}: {error}");
            }
        }
        Err(error) => {
            match pipeline
                .watcher
                .fail(request_id, error.is_terminal(), &error.to_string())
            {
                Ok(true) => eprintln!("x-websearch refused request {request_id}: {error}"),
                Ok(false) => eprintln!("x-websearch will retry request {request_id}: {error}"),
                Err(journal) => eprintln!("x-websearch request {request_id}: {journal}"),
            }
        }
    }
}

fn settle_pending_request(
    pipeline: &mut Pipeline,
    journal: &[x_websearch::watch::Pending],
    set: &attest::AttestorSet,
    request_id: u64,
) {
    let Some(entry) = journal
        .iter()
        .find(|entry| entry.request.request_id == request_id)
    else {
        pipeline.exchange.forget(request_id);
        return;
    };
    if !pipeline.watcher.eligible(request_id) || !still_canonical(pipeline, &entry.request) {
        return;
    }
    if let Some(submitter) = &pipeline.submitter {
        let binding = pipeline
            .watcher
            .journal()
            .into_iter()
            .find(|row| row.request.request_id == request_id);
        let Some(binding) = binding else {
            return;
        };
        let Some(source) = &binding.source else {
            return;
        };
        if let Err(error) = submitter.bind_source(&binding.request, source) {
            eprintln!("x-websearch request {request_id}: {error}");
            return;
        }
    }
    let signature_count = pipeline.exchange.collect(request_id, set);
    if pipeline.exchange.ready(request_id, set).is_some() {
        if let Err(error) = pipeline.watcher.transition(request_id, WorkStage::Quorum) {
            eprintln!("x-websearch request {request_id}: {error}");
            return;
        }
    }
    let settled = match &pipeline.submitter {
        Some(submitter) => settle(submitter, &pipeline.exchange, request_id, set),
        None => submit::request_status_at_depth(
            &pipeline.rpc,
            request_id,
            pipeline.watcher.confirmations(),
        )
        .map(|status| match status {
            submit::STATUS_PENDING => None,
            submit::STATUS_FULFILLED => Some(Outcome::AlreadyFulfilled),
            _ => Some(Outcome::Refunded),
        })
        .map_err(|error| error.to_string()),
    };
    match settled {
        Ok(Some(outcome)) => {
            if matches!(outcome, Outcome::Fulfilled | Outcome::AlreadyFulfilled) {
                pipeline.last_answer = Some((request_id, now_ms()));
            }
            pipeline.exchange.forget(request_id);
            if let Err(error) = pipeline.watcher.retire(request_id) {
                eprintln!("x-websearch request {request_id}: {error}");
            }
        }
        Ok(None) => {
            let signed = pipeline.submitter.as_ref().is_some_and(|submitter| {
                submitter
                    .journal()
                    .load(request_id)
                    .ok()
                    .flatten()
                    .is_some_and(|row| row.state == submit::JournalState::Signed)
            });
            if signed {
                let _ = pipeline.watcher.transition(request_id, WorkStage::Signed);
            } else if pipeline.exchange.ready(request_id, set).is_none() {
                let _ = pipeline
                    .watcher
                    .fail(request_id, false, "peer quorum unavailable");
            }
        }
        Err(error) => {
            if pipeline.submitter.as_ref().is_some_and(|submitter| {
                submitter
                    .journal()
                    .load(request_id)
                    .ok()
                    .flatten()
                    .is_some_and(|row| row.state == submit::JournalState::Signed)
            }) {
                let _ = pipeline.watcher.transition(request_id, WorkStage::Signed);
            }
            let _ = pipeline.watcher.fail(request_id, false, &error);
            eprintln!(
                "x-websearch request {request_id} with {signature_count} signatures: {error}"
            );
        }
    }
}

/// One attestation round: answer the newly confirmed requests, drop the
/// timed-out ones, exchange signatures and submit or settle each request.
fn attest_round(pipeline: &mut Pipeline, readiness: &Readiness) -> bool {
    let watched = match pipeline.watcher.poll() {
        Ok(_) => true,
        Err(error) => {
            eprintln!("x-websearch request watch failed: {error}");
            false
        }
    };
    let head = pipeline.watcher.last_head();
    if let Some(mut lag) = readiness.watch_lag.as_ref().and_then(|lag| lag.lock().ok()) {
        lag.head = head;
        lag.next_block = pipeline.watcher.next_block();
        lag.blocks_behind = lag.next_block.map(|next| {
            head.saturating_sub(pipeline.watcher.confirmations())
                .saturating_add(1)
                .saturating_sub(next)
        });
        lag.blocks_skipped = pipeline.watcher.skipped_blocks();
        if watched {
            lag.last_good_poll = Some(Instant::now());
        }
    }
    for request in pipeline.watcher.work() {
        attest_new_request(pipeline, &request, head);
    }
    for entry in pipeline.watcher.journal() {
        if entry.refused.is_some() && entry.stage != WorkStage::Reorged {
            retire_closed(pipeline, entry.request.request_id);
        }
    }
    pipeline.exchange.expire(head);
    let set = match submit::attestor_set(&pipeline.rpc) {
        Ok(set) => set,
        Err(error) => {
            eprintln!("x-websearch could not read the attestor set: {error}");
            return false;
        }
    };
    let journal = pipeline.watcher.journal();
    for request_id in pipeline.exchange.pending() {
        settle_pending_request(pipeline, &journal, &set, request_id);
    }
    watched
}

/// Re-validates a journalled request against the current head before any
/// further work or economic action. A request whose log is gone from its
/// block past the confirmation depth was reorged out: its signed transaction
/// is quarantined and its work record is explicitly refused.
fn still_canonical(pipeline: &mut Pipeline, request: &WebRequest) -> bool {
    let request_id = request.request_id;
    match pipeline.watcher.canonical(request) {
        Ok(Canonical::Present) => true,
        Ok(Canonical::NotFinal) => false,
        Ok(Canonical::Absent) => {
            eprintln!("x-websearch request {request_id} is no longer canonical; retiring it");
            if let Some(submitter) = &pipeline.submitter {
                if let Err(error) = submitter.abandon(request_id) {
                    eprintln!("x-websearch request {request_id}: {error}");
                    return false;
                }
            }
            if let Err(error) = pipeline.watcher.reorged(request_id) {
                eprintln!("x-websearch request {request_id}: {error}");
                return false;
            }
            pipeline.exchange.forget(request_id);
            false
        }
        Err(error) => {
            eprintln!("x-websearch request {request_id} canonical check: {error}");
            false
        }
    }
}

/// Drops a journalled request from the watcher once the chain closed it,
/// fulfilled or refunded; an open one stays journalled.
fn retire_closed(pipeline: &mut Pipeline, request_id: u64) {
    let Some(entry) = pipeline
        .watcher
        .journal()
        .into_iter()
        .find(|entry| entry.request.request_id == request_id)
    else {
        return;
    };
    if !still_canonical(pipeline, &entry.request) {
        return;
    }
    if let Some(submitter) = &pipeline.submitter {
        let Some(binding) = pipeline
            .watcher
            .journal()
            .into_iter()
            .find(|entry| entry.request.request_id == request_id)
        else {
            return;
        };
        let Some(source) = &binding.source else {
            return;
        };
        if let Err(error) = submitter.bind_source(&binding.request, source) {
            eprintln!("x-websearch request {request_id}: {error}");
            return;
        }
    }
    match submit::request_status_at_depth(
        &pipeline.rpc,
        request_id,
        pipeline.watcher.confirmations(),
    ) {
        Ok(status) if status != submit::STATUS_PENDING => {
            if status == submit::STATUS_FULFILLED {
                pipeline.last_answer = Some((request_id, now_ms()));
            }
            if let Some(submitter) = &pipeline.submitter {
                match submitter.acknowledge_closed(request_id) {
                    Ok(true) => {}
                    Ok(false) => return,
                    Err(error) => {
                        eprintln!("x-websearch request {request_id}: {error}");
                        return;
                    }
                }
            }
            pipeline.exchange.forget(request_id);
            if let Err(error) = pipeline.watcher.retire(request_id) {
                eprintln!("x-websearch request {request_id}: {error}");
            }
        }
        Ok(_) => {}
        Err(error) => eprintln!("x-websearch request {request_id} status: {error}"),
    }
}

/// Confirms a journalled fulfil, or submits one once the threshold is
/// reached. Only completed outcomes retire the request.
fn settle(
    submitter: &Submitter,
    exchange: &SignatureExchange,
    request_id: u64,
    set: &attest::AttestorSet,
) -> Result<Option<Outcome>, String> {
    if let Some(outcome) = submitter
        .confirm(request_id)
        .map_err(|error| error.to_string())?
    {
        if outcome.completed() {
            return Ok(Some(outcome));
        }
    }
    let Some(ready) = exchange.ready(request_id, set) else {
        return Ok(None);
    };
    submitter
        .submit(&ready)
        .map(|outcome| outcome.completed().then_some(outcome))
        .map_err(|error| error.to_string())
}

/// Reconciles canonical requests and journalled fulfilments in each attestation
/// round, every [`ATTEST_INTERVAL`] until `stop` is raised.
fn start_attestor(
    mut pipeline: Pipeline,
    stop: StopSignal,
    readiness: Arc<Readiness>,
) -> std::io::Result<JoinHandle<()>> {
    thread::Builder::new()
        .name("x-websearch-attestor".to_owned())
        .spawn(move || {
            while !stop.is_raised() {
                let started = Instant::now();
                let usable = attest_round(&mut pipeline, &readiness);
                if let Some(mut lag) = readiness.watch_lag.as_ref().and_then(|lag| lag.lock().ok()) {
                    lag.last_answer = pipeline.last_answer;
                }
                readiness.update("evm_attestor", "attestor_progress", usable);
                if stop.wait_timeout(ATTEST_INTERVAL.saturating_sub(started.elapsed())) {
                    break;
                }
            }
        })
}

/// Milliseconds since the Unix epoch.
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

/// One relay step: refresh the registered attestor set, then answer, exchange
/// and post the program requests.
fn relay_round(relay: &mut RelayParts) -> bool {
    let set_usable = match submit::attestor_set(&relay.rpc) {
        Ok(set) => {
            relay.relay.set = set;
            true
        }
        Err(error) => {
            relay.relay.set = attest::AttestorSet::default();
            eprintln!("x-websearch could not read the attestor set: {error}");
            false
        }
    };
    let progressed = match relay.relay.step() {
        Ok(steps) => {
            for step in steps {
                match step {
                    Step::Submitted {
                        program_id,
                        request_id,
                        outcome,
                    } => eprintln!(
                        "x-websearch program {} request {request_id}: {outcome:?}",
                        x_websearch::payment::hex(&program_id)
                    ),
                    Step::Discarded {
                        program_id,
                        request_id,
                        code,
                    } => eprintln!(
                        "x-websearch discarded program {} request {request_id}: {code}",
                        x_websearch::payment::hex(&program_id)
                    ),
                }
            }
            true
        }
        Err(error) => {
            eprintln!("x-websearch program relay step failed: {error}");
            false
        }
    };
    set_usable && progressed
}

/// Runs a relay step every interval on its own thread until `stop` is
/// raised. The journalled requests and submissions were loaded when the
/// relay opened, before this loop takes any new work.
fn start_relay(
    mut relay: RelayParts,
    stop: StopSignal,
    readiness: Arc<Readiness>,
) -> std::io::Result<JoinHandle<()>> {
    thread::Builder::new()
        .name("x-websearch-program-relay".to_owned())
        .spawn(move || {
            eprintln!("x-websearch program relay started");
            while !stop.is_raised() {
                let started = Instant::now();
                let usable = relay_round(&mut relay);
                readiness.update("program_relay", "relay_progress", usable);
                if let Ok(mut lag) = readiness.relay_lag.lock() {
                    let watcher = &relay.relay.watcher;
                    *lag = Some(serde_json::json!({
                        "role": "program_relay",
                        "head": watcher.last_head(),
                        "next_block": watcher.next_block(),
                        "blocks_behind": watcher.next_block().map_or(0, |next| watcher.last_head()
                            .saturating_sub(relay.confirmations)
                            .saturating_add(1)
                            .saturating_sub(next)),
                        "blocks_skipped": watcher.skipped_blocks(),
                        "pending": watcher.program_work().len(),
                    }));
                }
                if stop.wait_timeout(relay.interval.saturating_sub(started.elapsed())) {
                    break;
                }
            }
            eprintln!("x-websearch program relay stopped");
        })
}

fn describe(report: &CrawlReport) -> String {
    format!(
        "x-websearch crawl cycle finished: {} visited, {} indexed, {} deferred",
        report.pages.len(),
        report.indexed().count(),
        report.deferred
    )
}

/// Runs a crawl cycle over the seeds every `interval`, the first at once,
/// on its own thread until `stop` is raised.
fn start_crawler(
    mut crawler: Crawler,
    seeds: Vec<String>,
    interval: Duration,
    stop: StopSignal,
) -> std::io::Result<JoinHandle<()>> {
    thread::Builder::new()
        .name("x-websearch-crawler".to_owned())
        .spawn(move || {
            crawler.run_every(&seeds, interval, &stop, |result| match result {
                Ok(report) => eprintln!("{}", describe(&report)),
                Err(error) => eprintln!("x-websearch crawl cycle failed: {error}"),
            });
        })
}

/// Raises `stop` and stops the server on the first SIGTERM or SIGINT, on
/// its own thread. Every other signal keeps its default action.
fn start_signals(
    mut signals: Signals,
    stop: StopSignal,
    server: Stopper,
) -> std::io::Result<JoinHandle<Option<i32>>> {
    thread::Builder::new()
        .name("x-websearch-signals".to_owned())
        .spawn(move || {
            let received = signals.forever().next();
            stop.raise();
            server.stop();
            received
        })
}

fn signal_name(signal: i32) -> &'static str {
    match signal {
        SIGTERM => "SIGTERM",
        SIGINT => "SIGINT",
        _ => "a signal",
    }
}

/// Stops the loops, waits for them, and commits the index. `true` when
/// every step succeeded.
fn wind_down(
    stop: &StopSignal,
    signals: &Handle,
    watcher: JoinHandle<Option<i32>>,
    loops: Vec<JoinHandle<()>>,
    index: &WebIndex,
) -> bool {
    stop.raise();
    signals.close();
    let mut clean = true;
    match watcher.join() {
        Ok(Some(signal)) => eprintln!("x-websearch stopping on {}", signal_name(signal)),
        Ok(None) => {}
        Err(_) => {
            eprintln!("x-websearch stopped: the signal thread panicked");
            clean = false;
        }
    }
    for handle in loops {
        if handle.join().is_err() {
            eprintln!("x-websearch stopped: a sidecar thread panicked");
            clean = false;
        }
    }
    if let Err(error) = index.commit() {
        eprintln!("x-websearch stopped: index commit failed: {error}");
        clean = false;
    }
    clean
}

fn main() -> ExitCode {
    let Some((path, command)) = invocation(std::env::args_os().skip(1)) else {
        eprintln!("Paxeer X Network web search sidecar");
        eprintln!("usage: x-websearch --config PATH");
        eprintln!("       x-websearch --config PATH receiver-status");
        eprintln!("       x-websearch --config PATH bind-receiver --identity-key-file PATH");
        return ExitCode::from(2);
    };
    let config = match x_websearch::load(&path) {
        Ok(config) => config,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };
    let identity_path = match &command {
        CommandMode::Serve => None,
        CommandMode::ReceiverStatus => Some(None),
        CommandMode::BindReceiver(path) => Some(Some(path.as_path())),
    };
    if let Some(identity_path) = identity_path {
        return match x_websearch::receiver::run(&config, identity_path) {
            Ok(report) => {
                println!("{report}");
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("x-websearch receiver command: {error}");
                ExitCode::FAILURE
            }
        };
    }
    let keys = match KeyFiles::from_env().and_then(|files| files.load()) {
        Ok(keys) => keys,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };
    let assembled = assemble(&config, &keys);
    drop(keys);
    let Assembled {
        routes,
        crawler,
        index,
        pipeline,
        relay,
        probe,
    } = match assembled {
        Ok(assembled) => assembled,
        Err(error) => {
            eprintln!("x-websearch refused startup: {error}");
            return ExitCode::from(2);
        }
    };
    if let Ok(reason) = probe.payment_reason.lock() {
        if let Some(reason) = reason.as_deref() {
            eprintln!(
                "x-websearch payment unresolved: receiver 0x{}: {reason}",
                x_websearch::payment::hex(&probe.gate.receiver_address())
            );
        }
    }
    let signals = match Signals::new([SIGTERM, SIGINT]) {
        Ok(signals) => signals,
        Err(error) => {
            eprintln!("x-websearch refused startup: signal handling: {error}");
            return ExitCode::FAILURE;
        }
    };
    let server =
        match Server::bind(config.listen, Limits::default(), routes).and_then(Server::spawn) {
            Ok(server) => server,
            Err(error) => {
                eprintln!("x-websearch refused startup: listen: {error}");
                return ExitCode::FAILURE;
            }
        };
    let stop = StopSignal::new();
    let handle = signals.handle();
    let watcher = match start_signals(signals, stop.clone(), server.stopper()) {
        Ok(watcher) => watcher,
        Err(error) => {
            eprintln!("x-websearch refused startup: signal thread: {error}");
            drop(server.shutdown());
            return ExitCode::FAILURE;
        }
    };
    let (loops, started) = start_loops(
        crawler,
        pipeline,
        relay,
        config.seeds.clone(),
        config.crawl_interval(),
        probe,
        &stop,
    );
    match &started {
        Ok(()) => eprintln!("x-websearch listening on {}", config.listen),
        Err(error) => {
            eprintln!("x-websearch refused startup: {error}");
            server.stopper().stop();
        }
    }
    let outcome = server.wait();
    if let Err(error) = &outcome {
        eprintln!("x-websearch stopped: {error}");
    }
    let clean = wind_down(&stop, &handle, watcher, loops, &index);
    if started.is_ok() && outcome.is_ok() && clean {
        eprintln!("x-websearch stopped cleanly");
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

/// Starts the crawler, with an attestor key the attestor loop, and with the
/// submitter key the EVM program relay. The handles of the threads that started
/// come back with the first failure.
fn start_loops(
    crawler: Crawler,
    pipeline: Option<Pipeline>,
    relay: Option<RelayParts>,
    seeds: Vec<String>,
    interval: Duration,
    probe: ReadinessProbe,
    stop: &StopSignal,
) -> (Vec<JoinHandle<()>>, Result<(), String>) {
    let mut loops = Vec::with_capacity(4);
    let readiness = Arc::clone(&probe.readiness);
    let probe_stop = stop.clone();
    match thread::Builder::new()
        .name("x-websearch-readiness".to_owned())
        .spawn(move || {
            while !probe_stop.is_raised() {
                probe.check();
                if probe_stop.wait_timeout(Duration::from_secs(5)) {
                    break;
                }
            }
        }) {
        Ok(handle) => loops.push(handle),
        Err(error) => return (loops, Err(format!("readiness thread: {error}"))),
    }
    match start_crawler(crawler, seeds, interval, stop.clone()) {
        Ok(handle) => loops.push(handle),
        Err(error) => return (loops, Err(format!("crawler thread: {error}"))),
    }
    if let Some(pipeline) = pipeline {
        match start_attestor(pipeline, stop.clone(), Arc::clone(&readiness)) {
            Ok(handle) => loops.push(handle),
            Err(error) => return (loops, Err(format!("attestor thread: {error}"))),
        }
    }
    if let Some(relay) = relay {
        match start_relay(relay, stop.clone(), Arc::clone(&readiness)) {
            Ok(handle) => loops.push(handle),
            Err(error) => return (loops, Err(format!("program relay thread: {error}"))),
        }
    }
    (loops, Ok(()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_readiness_checks_signed_time_and_nonce() -> Result<(), Box<dyn std::error::Error>> {
        use k256::elliptic_curve::rand_core::OsRng;
        use x_websearch::payment::hex;

        let key = k256::ecdsa::SigningKey::random(&mut OsRng);
        let signer = attest::signer_address(&key);
        let set = attest::AttestorSet { signers: vec![signer], threshold: 1 };
        let nonce = [9; 32];
        let now = 100_000_u64;
        let signed = |checked| -> Result<serde_json::Value, Box<dyn std::error::Error>> {
            let digest = peer_readiness_digest(125, signer, nonce, true, checked);
            let signature = attest::sign_digest(&key, &digest)?;
            Ok(serde_json::json!({
                "peer_exchange_usable": true,
                "attestor_signer": hex(&signer),
                "peer_readiness": {
                    "network_id": 125, "nonce": hex(&nonce),
                    "checked_at_unix_ms": checked, "signature": hex(&signature),
                },
            }))
        };
        let verify = |value: &serde_json::Value| verify_peer(value, 125, &set, nonce, now);
        for time in [now + 25, now + 5_000, now, now - 60_000] {
            assert_eq!(verify(&signed(time)?), Ok(signer));
        }
        for time in [now + 5_001, now + 6_000, now - 60_001, now - 61_000, u64::MAX] {
            assert_eq!(verify(&signed(time)?), Err("stamp"));
        }
        let mut value = signed(now)?;
        assert_eq!(verify_peer(&value, 125, &set, [8; 32], now), Err("nonce"));
        assert_eq!(verify_peer(&value, 1, &set, nonce, now), Err("network"));
        assert_eq!(verify_peer(&value, 125, &Default::default(), nonce, now), Err("not_in_set"));
        value["peer_readiness"]["checked_at_unix_ms"] = serde_json::json!(now + 25);
        assert_eq!(verify(&value), Err("signature"));
        value["peer_exchange_usable"] = serde_json::json!(false);
        assert_eq!(verify(&value), Err("not_usable"));
        Ok(())
    }

    #[test]
    fn peer_readiness_reports_only_position_and_result() {
        let mut readiness = Readiness::new(125, true, false);
        readiness.peers = Mutex::new(vec![
            PeerCheck { peer: 1, result: "unreachable" },
            PeerCheck { peer: 2, result: "stamp" },
        ]);
        assert_eq!(readiness.snapshot().1["peer_checks"], serde_json::json!([
            {"peer": 1, "result": "unreachable"},
            {"peer": 2, "result": "stamp"},
        ]));
    }

    #[test]
    fn ordinary_watch_age_advances_between_polls() -> Result<(), Box<dyn std::error::Error>> {
        let mut readiness = Readiness::new(1, true, false);
        readiness.submitter = Some([0x42; 20]);
        assert!(readiness.snapshot().1["submitter"]["balance_wei"].is_null());
        readiness.balance_wei = Mutex::new(Some(9_000_000_000_000_000_001));
        let lag = readiness.watch_lag.as_ref().ok_or("ordinary watcher")?;
        {
            let mut watch = lag.lock().map_err(|_| "watch lock")?;
            watch.last_good_poll = Instant::now().checked_sub(Duration::from_secs(9));
            watch.last_answer = Some((17, 123_456));
        }
        let (_, snapshot) = readiness.snapshot();
        let watch = &snapshot["watch_lag"];
        assert_eq!(snapshot["submitter"]["address"], format!("0x{}", "42".repeat(20)));
        assert_eq!(snapshot["submitter"]["balance_wei"], "9000000000000000001");
        assert_eq!(snapshot["source_revision"], serde_json::json!(option_env!("PAXEER_X_SOURCE_REVISION")));
        assert!(watch["seconds_since_last_good_poll"].as_u64().ok_or("age")? >= 9);
        assert_eq!(watch["last_answered_request_id"], 17);
        assert_eq!(watch["last_answered_at_unix_ms"], 123_456);
        assert!(snapshot.get("relay_lag").is_none());
        Ok(())
    }

    #[test]
    fn exact_config_arguments_required() {
        assert_eq!(
            config_path(["--config".into(), "x-websearch.json".into()]),
            Some(PathBuf::from("x-websearch.json"))
        );
        for args in [
            vec![],
            vec!["--config"],
            vec!["--other", "x-websearch.json"],
            vec!["--config", ""],
            vec!["--config", "x-websearch.json", "extra"],
        ] {
            assert_eq!(config_path(args.into_iter().map(OsString::from)), None);
        }
    }

    #[test]
    fn a_settled_journal_entry_completes_the_request_before_any_call(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let scratch =
            std::env::temp_dir().join(format!("x-websearch-main-settle-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&scratch);
        let mut secret = [0_u8; 32];
        secret[0] = 0x5a;
        secret[31] = 1;
        let key = k256::ecdsa::SigningKey::from_slice(&secret)?;
        let unreachable = EvmRpc::new("http://127.0.0.1:1")?;
        let submitter = Submitter::open(unreachable, key, 713_714, &scratch.join("submit"))?;
        submitter.journal().store(&submit::JournalEntry {
            request_id: 7,
            state: submit::JournalState::AlreadyFulfilled,
            transaction: None,
        })?;
        let exchange = SignatureExchange::open(&scratch.join("attest"), &[])?;
        let set = attest::AttestorSet::default();
        assert_eq!(settle(&submitter, &exchange, 7, &set), Ok(Some(Outcome::AlreadyFulfilled)));
        assert_eq!(settle(&submitter, &exchange, 8, &set), Ok(None));
        std::fs::remove_dir_all(&scratch)?;
        Ok(())
    }

    #[test]
    fn a_crawl_report_is_described_by_its_counts() {
        let report = CrawlReport {
            pages: Vec::new(),
            deferred: 3,
        };
        assert_eq!(
            describe(&report),
            "x-websearch crawl cycle finished: 0 visited, 0 indexed, 3 deferred"
        );
    }
}
