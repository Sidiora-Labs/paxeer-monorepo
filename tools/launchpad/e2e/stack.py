"""Launch independent loopback processes. No SQL or message trade producer."""

import os, json, time, subprocess as sp, atexit, secrets, base64, shutil, urllib.request as req, tempfile, signal
from pathlib import Path as P
import authority

root = P.cwd()
o = P(os.environ["LPW_OUT"])
os.umask(0o077)
d = P(tempfile.mkdtemp(dir=o, prefix="stack-"))
print(d, flush=True)
os.environ["TMPDIR"] = str(d)
os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
os.chdir(d)
market = json.loads((o / "chain/market.json").read_text())
pool = market["pool"].lower()
rpc = "http://127.0.0.1:18407"


def block(height):
    data = json.dumps(
        dict(
            id=1,
            jsonrpc="2.0",
            method="eth_getBlockByNumber",
            params=[hex(height), False],
        )
    ).encode()
    return json.load(
        req.urlopen(req.Request(rpc, data, {"Content-Type": "application/json"}))
    )["result"]


assert block(0)["hash"] == market["genesis"]


def dump(p, v):
    p.write_text(json.dumps(v))


def read(p):
    return json.loads(p.read_text())


def wait(p):
    for i in range(1200):
        if p.exists() and p.stat().st_size:
            return read(p)
        time.sleep(0.05)
    raise RuntimeError(p)


children = []


def start(name, cmd, env=None):
    f = (d / name).open("w")
    a = sp.Popen(
        cmd,
        env=dict(os.environ, **(env or {})),
        stdin=sp.DEVNULL,
        stdout=f,
        stderr=f,
        text=True,
        bufsize=1,
    )
    children.append(a)
    return a


def stop():
    for a in children[::-1]:
        if a.poll() is None:
            a.terminate()
    for a in children[::-1]:
        if a.poll() is None:
            try:
                a.wait(4)
            except sp.TimeoutExpired:
                a.kill()
                a.wait()
    for name in ("info", "binding", "cred", "tls.key"):
        (d / name).unlink(missing_ok=True)
    for folder in [
        *d.glob("TestRig*"),
        *d.glob("TestPeers*"),
        d / "pg",
        *d.glob("store[0-2]"),
    ]:
        if folder.is_dir():
            shutil.rmtree(folder)


atexit.register(stop)

signal.signal(signal.SIGTERM, lambda *_: exit())
sp.run(
    [
        "initdb",
        "-D",
        d / "pg",
        "-U",
        "kindle_fixture",
        "-A",
        "trust",
        "--no-locale",
        "-E",
        "UTF8",
    ],
    check=True,
    stdout=sp.DEVNULL,
)
pg = start(
    "pg.log",
    [
        "postgres",
        "-D",
        d / "pg",
        "-k",
        d,
        "-h",
        "127.0.0.1",
        "-p",
        "25433",
        "-c",
        "track_commit_timestamp=on",
        "-N",
        "300",
    ],
)
time.sleep(1)
if pg.poll() != None:
    raise RuntimeError("PostgreSQL failed")
sp.run(
    [
        "createdb",
        "-h",
        "127.0.0.1",
        "-p",
        "25433",
        "-U",
        "kindle_fixture",
        "kindle_fixture",
    ],
    check=True,
)
sp.run(
    [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        d / "tls.key",
        "-out",
        d / "tls.crt",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
    ],
    stderr=sp.DEVNULL,
    check=True,
)
os.environ["SSL_CERT_FILE"] = str(d / "tls.crt")
archive = "https://127.0.0.1:18448"
start("rpc", ["python3", root / "tools/launchpad/e2e/rpc.py"])
for i in range(3):
    start(
        "nats" + str(i),
        [
            o / "bin/nats-server",
            "--tls",
            "--tlscert",
            d / "tls.crt",
            "--tlskey",
            d / "tls.key",
            "-js",
            "-sd",
            d / ("store" + str(i)),
            "-a",
            "127.0.0.1",
            "-p",
            str(31222 + i),
            "-n",
            "trace" + str(i),
            "--cluster_name",
            "trace",
            "--cluster",
            "nats://127.0.0.1:" + str(32222 + i),
            "--routes",
            ",".join("nats://127.0.0.1:" + str(32222 + j) for j in range(3) if j != i),
        ],
    )
start("redis", ["redis-server", "--bind", "127.0.0.1", "--port", "31379", "--save", ""])
nats = "tls://127.0.0.1:31222"

start(
    "bootstrap",
    [o / "bin/bootstrap", "-test.v", "-test.run=TestRig$"],
    dict(
        TRACEPG="postgres://kindle_fixture@127.0.0.1:25433/kindle_fixture?sslmode=disable",
        DIR=str(d),
    ),
)
info = wait(d / "info")
info.update(rpc=rpc, anchor=block(1)["hash"])
start(
    "peers",
    [o / "bin/peers", "-test.run=TestPeers$"],
    dict(POOL=pool, PEERS=str(d / "binding")),
)
binding, rkeys = wait(d / "binding")
deploy = root / "deploy/launchpad"
docs = deploy / "documents"
v = d / "values"
shutil.copytree(docs / "values", v)
(v / "expected-schema").mkdir(exist_ok=True)
services = {
    "indexer": ("indexer_runtime", "indexerd", "indexerd"),
    "pnl": ("pnl_runtime", "pnld", "pnld"),
    "stats": ("stats_runtime", "statsd", "statsd"),
    "ranking": ("ranking_runtime", "rankingd", "rankingd"),
    "charts": ("candles_runtime", "chartsd", "chartsd"),
    "api": ("api_rest_runtime", "apid:rest", "apid"),
    "api-sockets": ("api_sockets_runtime", "apid:sockets", "apid"),
}
topics = [
    "market.trades." + pool,
    "market.candles." + pool + ".1m",
    "market.stats." + pool,
    *("market.rankings." + category for category in (
        "trending", "breakout", "volume", "gainers", "losers", "movers", "unusual", "new",
    )),
]
a = read(v / "api-sockets.example.json")[0]
b = read(v / "broker.example.json")
cons = []
for i, topic in enumerate(topics):
    c = dict(a, Subject=topic, Durable="probe_" + str(i))
    if topic.startswith("market.rankings."):
        c["Stream"] = next(s["name"] for s in b["streams"] if "market.rankings.*" in s["subjects"])
    cons.append(c)
    c = dict(c)
    c["FetchWait"] = c.pop("FetchWaitMS") * 1000000
    c["AckWait"] = c.pop("AckWaitMS") * 1000000
    b["durables"].append(c)
dump(v / "api-sockets.example.json", cons)
dump(v / "broker.example.json", b)
sp.run(
    [
        o / "bin/provision",
        "provision",
        "--document",
        v / "broker.example.json",
        "--broker-env",
        "TN",
        "--credentials-file",
        d / "cred",
    ],
    env=dict(os.environ, TN=nats),
    check=True,
)
budget = read(v / "common.example.json")
budget["targets"][0].update(host="127.0.0.1", port=25433, maxConnections=300)
for svc, (role, r, binary) in services.items():
    db = info["DB"]["Runtimes"][role]
    (v / "expected-schema" / f"{svc}.json").write_bytes(
        base64.b64decode(db["ExpectedSchema"])
    )
    for c in budget["clients"]:
        if c["role"] == r:
            c.update(alias=info["DB"]["Name"], user=db["Role"], transport="direct")
            if svc in ("stats", "ranking"):
                c.update(queryClass="batch", maxConnections=4)
            if svc == "api-sockets":
                c.update(maxConnections=3)
dump(v / "common.example.json", budget)
for svc in list(services)[:-1]:
    path = v / f"{svc}.example.json"
    val = read(path)
    if svc == "charts":
        val["features"].update(
            anchorHeight=1,
            anchorHash=info["anchor"],
        )
    if svc == "ranking":
        val.update({k: binding[k] for k in val if k in binding})
    if svc == "indexer":
        val["primary_endpoint"] = "https://127.0.0.1:18407"
    if svc in ("stats", "pnl", "indexer"):
        val["region"] = "fixture-loopback"
    if svc == "charts":
        val["delivery"]["region"] = "fixture-loopback"
    if svc == "api":
        val["stream_relay"]["region"] = "fixture-loopback"
    dump(path, val)
contract = read(deploy / "railway/variables.json")
ports = dict(
    indexer=18409, pnl=18404, stats=18403, ranking=18410, charts=18408, api=18401
)
ports["api-sockets"] = 18402
streamkey = secrets.token_hex(16)
envs = {}
for i, (svc, (role, r, binary)) in enumerate(services.items()):
    sp.run(
        [
            "python3",
            docs / "compose.py",
            "--examples",
            v,
            "--out",
            d / "composed",
            "--service",
            svc,
        ],
        check=True,
    )
    db = info["DB"]["Runtimes"][role]
    env = dict(contract[svc]["fixed"])
    env.update(read(d / "composed" / f"{svc}.json"))
    url = "redis://127.0.0.1:31379"
    env.update(
        PORT=str(ports[svc]),
        BIND_ADDRESS="127.0.0.1",
        RUNTIME_PROFILE="owned_local",
        DATABASE_URL=db["DSN"],
        REDIS_URL=url,
        REDIS_BULL_URL=url,
        DB_POOL_ID=next(c["poolId"] for c in budget["clients"] if c["role"] == r),
        ZONE="zone-a",
        INSTANCE_ID="trace" + str(i),
        RPC_URL=info["rpc"],
        NATS_URL=nats,
        NATS_CREDENTIALS=str(d / "cred"),
        WEBHOOK_HMAC_SECRET=secrets.token_hex(32),
        IDENTITY_SERVICE_URL="https://127.0.0.1:18448",
        LOG_LEVEL="info",
    )
    if svc == "pnl":
        env["RPC_URL_FALLBACK"] = archive
    if svc == "ranking":
        env.update(rkeys, RANKING_PRIVATE_LISTEN_ADDRESS="127.0.0.1:18443")
    if svc == "stats":
        env.update(
            info["stats"],
            IDENTITY_MTLS_CA_FILE=str(d / "cert"),
            IDENTITY_MTLS_CLIENT_CERT_FILE=str(d / "cert"),
            STATS_AUDIT_KEY=secrets.token_hex(32),
            STATS_CURSOR_KEY=secrets.token_hex(32),
        )
    if svc.startswith("api"):
        env.update(
            info["api"],
            IDENTITY_ASSERTION_ISSUER="api",
            STREAM_SIGNING_KEY=streamkey,
            CORS_ALLOWED_ORIGINS=os.environ["NEXT_PUBLIC_CANONICAL_ORIGIN"],
        )
        if svc == "api":
            env.update(
                API_PRIVATE_LISTEN_ADDRESS="127.0.0.1:18444",
                STATS_SERVICE_URL="http://127.0.0.1:18403",
                NETWORK_AUTHORITY_CONFIG_FILE=str(v / "network-authority.json"),
                NETWORK_RPC_URL=archive,
                ACCOUNT_SERVICE_TOKEN=secrets.token_hex(32),
                SOCIAL_SERVICE_TOKEN=secrets.token_hex(32),
                DISCOVERY_CURSOR_KEY=secrets.token_hex(32),
                DISCOVERY_INTERNAL_TOKEN=secrets.token_hex(32),
            )
    print(svc, "missing", set(contract[svc]["required"]) - env.keys())
    if svc == "indexer":
        authority.bind(env, root, o, d, market, rpc, block, pages=os.getenv("RIG_PAGES") == "1")
    envs[svc] = env

if os.getenv("RIG_PAGES") == "1":
    config = authority.bind_api(envs["api"], o, d, market)
    services["api"] = (*services["api"][:2], "pages-api")

pages = os.getenv("RIG_PAGES") == "1"
procs = {}
for svc, env in envs.items():
    cmd = [o / "bin" / services[svc][2]]
    procs[svc] = start(svc, cmd, env)
    # Avoid simultaneous cold role checks competing for the SQL deadline.
    if pages:
        for attempt in range(3):
            try:
                procs[svc].wait(2)
            except sp.TimeoutExpired:
                break
            if "statement timeout" not in (d / svc).read_text():
                break
            procs[svc] = start(svc, cmd, env)

if pages:
    authority.profile(o, config, os.environ["NEXT_PUBLIC_CANONICAL_ORIGIN"])
else:
    time.sleep(10)
deadline = time.monotonic() + 120
while True:
    statuses = {}
    for svc, p in procs.items():
        try:
            with req.urlopen(
                f"http://127.0.0.1:{ports[svc]}/health/ready", timeout=2
            ) as response:
                statuses[svc] = response.status
        except OSError as e:
            statuses[svc] = str(e) if p.poll() is None else f"exit {p.poll()}"
    if not pages or all(value == 200 for value in statuses.values()):
        break
    if time.monotonic() >= deadline or any(p.poll() is not None for p in procs.values()):
        raise RuntimeError(statuses)
    time.sleep(1)
print(statuses, flush=True)
dump(d / "statuses.json", statuses)
dump(o / "service-status.json", statuses)
time.sleep(7200 if os.getenv("RIG_PAGES") == "1" else 3600)
