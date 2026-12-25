#!/usr/bin/env python3
"""Generate precompiles.md by default, or the full system reference in an output directory."""
import ast
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def rel(path):
    return path.relative_to(ROOT).as_posix()


def read(path):
    return path.read_text(encoding="utf-8")


PAGES = Path(__file__).with_name("pages")


def render(name, **fields):
    template = read(PAGES / name)
    def expand(match):
        return str(fields[match[1]]).rstrip("\n")
    return name, re.sub(r"{{([\w.-]+)}}", expand, template)


def check_keys(notes, names):
    missing = set(notes) - set(names)
    if missing:
        raise ValueError(f"Unknown review keys: {sorted(missing)}")


def cell(value):
    return str(value).replace("|", "\\|").replace("\n", " ")


def table(headers, rows):
    out = ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers)]
    out += ["| " + " | ".join(cell(v) for v in row) + " |" for row in rows]
    return "\n".join(out) + "\n"


def go_sources(directory):
    return sorted(p for p in directory.glob("*.go") if not p.name.endswith("_test.go"))


# Hosted route catalogue ----------------------------------------------------

GATEWAY = ROOT / "services/platform/hosted/gateway"
EXPLORER = ROOT / "services/explorer/backend/apps/block_scout_web/lib/block_scout_web"


def gateway(name):
    return read(GATEWAY / "src" / (name + ".rs"))


def rust_array(text, name):
    return re.search(r"(?:static|const) " + name + r": [^\n]+ = &\[(.*?)\n\];", text, re.S)[1]


def explorer_routes(fields):
    proxy = gateway("explorer_proxy")
    target = gateway("explorer_target")
    prefix = re.search(r'const PREFIX: &str = "([^"]+)"', target)[1]
    fields.update(prefix=prefix, socket=re.search(r'const SOCKET_PATH: &str = "([^"]+)"', proxy)[1],
                  max_target=re.search(r"MAX_TARGET: usize = (\d+)", target)[1],
                  max_path=re.search(r"path.len\(\) > (\d+)", target)[1],
                  max_query=re.search(r"query.len\(\) > (\d+)", target)[1],
                  segment=re.search(r"got.len\(\) > (\d+)", proxy)[1],
                  hash_len=re.search(r"hash.len\(\) == (\d+)", proxy)[1])
    block = rust_array(proxy, "ROUTES")
    policy = {"true": "Session/CSRF", "false": "Explorer origin/header checks"}
    routes = {}
    for row in re.findall(r'Route\s*\{((?:[^{}"]|"[^"]*")*)\},', block):
        verb = re.search(r'method:\s*"(\w+)"', row)[1]
        path = re.search(r'path:\s*"([^"]+)"', row)[1]
        routes[path, verb] = policy[re.search(r'session_csrf:\s*(\w+)', row)[1]]
    if not routes or len(routes) != len(re.findall(r"\bRoute\s*\{", block)):
        raise ValueError("Unparsed or duplicate explorer route")

    # The two special tables cover the controllers in the backend admission
    # inventory. Join their actual Phoenix declarations to the Rust allowlist.
    inventory_path = EXPLORER / "routers/hosted_route_admission.json"
    inventory = json.loads(read(inventory_path))
    fields.update(inventory=rel(inventory_path), api_router=inventory["backend_router"])
    router = read(ROOT / inventory["backend_router"])
    controllers = {r["controller"].split(".")[-1] for r in inventory["rest_routes"]}
    api = re.search(r'scope "([^"]+)" do\s+.*?forward\("/", ApiRouter\)', read(EXPLORER / "router.ex"), re.S)[1]
    version = re.search(r'scope "([^"]+)", as: :api_v2 do', router)[1]
    actions = {}
    for scope, body in re.findall(r'^    scope "([^"]+)" do\n(.*?)^    end', router, re.M | re.S):
        for method, tail, controller, action in re.findall(
                r'(\w+)\("([^"]+)", [\w.]*\.(\w+Controller), :(\w+)\)', body):
            if controller in controllers:
                path = re.sub(r":(\w+)", r"{\1}", (api + version + scope + tail).rstrip("/"))
                actions[path, method.upper()] = f"{controller}.{action}"
    check_keys(controllers, [a.split(".")[0] for a in actions.values()])
    basic, feed, filters, backend = [], [], [], []
    for key, label in sorted(routes.items()):
        path, verb = key
        if key not in actions:
            basic.append([verb, f"`{path}`", label])
            continue
        action = actions.pop(key)
        group = feed if action.startswith("FeedController.") else filters
        group.append([verb, f"`{prefix}{path}`", f"`{action}`"])
    for (path, verb), action in sorted(actions.items()):
        backend.append([verb, f"`{path}`", f"`{action}`"])
    fields["explorer"] = reviewed_table(["Method", "Upstream path", "Policy"], basic)
    for name, rows in (("feed", feed), ("filters", filters), ("backend", backend)):
        header = "Backend path" if name == "backend" else "Admitted hosted path"
        fields[name] = reviewed_table(["Method", header, "Backend action"], rows)
    fields["backend_intro"] = ("The following backend route is" if len(backend) == 1 else
                               "The following backend routes are")
    fields["feed_count"] = count_word(len(feed))
    fields["filter_count"] = count_word(len(filters))
    for key, suffix in (("archive_prefix", "/archive/anchors"), ("tx_prefix", "/signature")):
        path, = [p for p, _ in routes if p.endswith(suffix)]
        fields[key] = prefix + path.rsplit("/", 1)[0] + "/"
    check_keys([fields["socket"]], [path for path, verb in routes])
    return inventory


def frontend_pages(fields, inventory, notes):
    ui = gateway("ui_proxy")
    pages = re.findall(r'"([^"]+)"', rust_array(ui, "PAGES"))
    api = re.findall(r'\(\s*"GET",\s*"([^"]+)"', rust_array(ui, "API"))
    fields["wallet_root"] = re.search(r'let wallet = path == "([^"]+)"', ui)[1]
    fields["page_methods"] = "/".join(re.search(r'matches!\(method, "(\w+)" \| "(\w+)"', ui).groups())
    # Common page examples, grouped by audience. Take complete patterns
    # (including dynamic segments) from the frontend, in review order.
    groups = {
        "home": ("", "/"),
        "blocks": ("/blocks", "/block/["),
        "transactions": ("/txs", "/tx/["),
        "accounts": ("/accounts", "/address/["),
        "tokens": ("/tokens", "/token/["),
        "advanced": ("/advanced-filter",),
        "account": ("/account/api-key", "/account/watchlist", "/account/custom-abi"),
        "native": ("/paxeer-x/account/", "/paxeer-x/archive/receipts", "/paxeer-x/archive/receipts/[",
                   "/paxeer-x/archive/anchors"),
        "health": ("/api/healthz", "/node-api/healthz"),
    }
    rows, shown = [], set()
    for key, names in groups.items():
        examples = []
        for name in names:
            candidates = api if key == "health" else pages
            pattern = fields["cookie"] + name
            if name.endswith(("[", "/")) and name != "/":
                matches = [p for p in candidates if p.startswith(pattern) and p.count("/") == pattern.count("/")]
            else:
                matches = [p for p in candidates if p == pattern]
            if len(matches) != 1:
                raise ValueError(f"Review explorer page example {name}: {matches}")
            if key == "advanced":
                fields["advanced_page"] = matches[0]
            if key != "health":
                shown.add(matches[0])
            examples.append(f"`{matches[0]}`")
        rows.append([", ".join(examples), notes.pop("page." + key)])
    fields["pages"] = reviewed_table(["Hosted page", "Purpose"], rows)
    patterns = inventory["page_patterns"]
    check_keys(patterns, pages)
    fields["feed_pages"] = ",\n".join(f"`{p}`" for p in patterns[:-1]) + f" and `{patterns[-1]}`"
    wallet_examples = {fields["wallet_root"] + "/" + n for n in ("", "offline/", "privacy/", "surfaces/bridge/")}
    check_keys(wallet_examples, pages)
    examples = [p for p in pages if p in wallet_examples]
    home, offline, privacy, bridge = examples
    fields["wallet_examples"] = f"`{home}`, `{offline}`,\n`{privacy}` and `{bridge}`"
    # The review uses only common node, account and native pages. These
    # other UI sections have no examples. Compare in both directions so a
    # new section or a stale exclusion needs a decision.
    other = set(pages) - shown - wallet_examples - set(patterns)
    excluded = {
        "explorer": """404 account accounts address api-docs apps auth batches blobs block cc chain chakra
            contract-verification cross-chain-tx csv-export deposits dispute-games ecosystems epochs
            essential-dapps gas-tracker hot-contracts internal-txs interop-messages login mud-worlds
            name-services op operation operations ops output-roots pools public-tags search-results
            sprite stats token token-transfers txn-withdrawals txs uptime validators verified-contracts
            visualize withdrawals""".split(),
        "wallet": ["", "account", "auth", "surfaces"],
    }
    sections = {"/" + root + "/" + child for root, children in excluded.items() for child in children}
    actual = {"/".join(p.split("/")[:3]).rstrip("/") if p != fields["wallet_root"] else p + "/" for p in other}
    if actual != sections:
        raise ValueError(f"Review unlisted UI sections: {actual ^ sections}")


def wallet_routes(fields, hosted):
    root = ROOT / "services/wallet/gateway/src"
    index = root / "index.ts"
    fields["wallet_index"] = rel(index)
    source = read(index)
    imports = re.findall(r"from '\./(routes/\w+)\.js'", source)
    handlers = {}
    for src in [index] + [root / (path + ".ts") for path in imports]:
        text = read(src)
        constants = dict(re.findall(r"const (\w+) = '([^']+)'", text))
        for match in re.finditer(r"app\.(get|post|delete|put|patch)\(\s*('[^']+'|\w+),\s*(?:\{([^}]+)\})?", text):
            verb, value, opts = match.groups()
            path = value.strip("'") if value.startswith("'") else constants.get(value)
            if not path or not (path.startswith(("/v1/wallet/", "/v1/agent/actions/")) or
                                src == index or src.stem == "readiness"):
                continue
            guard = re.search(r"preHandler:\s*(\w+)", opts or "")
            if path in handlers:
                raise ValueError(f"Duplicate wallet path {path}")
            handlers[path] = (verb.upper(), path, guard[1] if guard else None, src)

    # The review lists transaction entry points and approvals, with legacy
    # and agent actions in their own paragraphs. Send outcome polling is separate.
    ordered = ("provision", "me", "sign", "send", "sign-digest", "sign-message", "sign-typed-data",
               "evm/review", "evm/approve", "evm/sign", "evm/approvals/:id",
               "sponsored/quote", "sponsored/submit", "sponsored/status")
    rows = []

    def consume(path):
        if path not in handlers:
            raise ValueError(f"Unknown wallet registration: {path}")
        return handlers.pop(path)

    for key in ordered:
        method, path, guard, src = consume("/v1/wallet/" + key)
        if not guard:
            raise ValueError(f"Missing wallet guard at {path}")
        if key == "sponsored/quote":
            fields["sponsored"] = path
        if key.startswith(("evm/", "sponsored/")):
            check_keys([(method, path)], hosted)
        rows.append([method, f"`{path}`", guard, f"[{src.name}](../../{rel(src)})"])
    for path, label in (("/healthz", "Public service health"), ("/readyz", "Service readiness"),
                        ("/v1/admin/readiness", None)):
        method, path, guard, src = consume(path)
        if label is None:
            admin = read(src).split("'" + path + "'")[1]
            label = re.search(r"header.startsWith\('(\w+) ", admin)[1] + " `" + re.search(r"!env\.(\w+)", admin)[1] + "`"
        rows.append([method, f"`{path}`", guard or label, f"[{src.name}](../../{rel(src)})"])
    fields["wallet"] = reviewed_table(["Method", "Upstream path", "Guard", "Handler source"], rows)
    for key in ("review", "approve", "sign", "approvals/:id"):
        method, path, _, src = consume("/v1/wallet/lx/" + key)
        fields["legacy_source"] = rel(src)
        check_keys([(method, path)], hosted)
        fields["lx_" + key.split("/")[0]] = path
    for key, suffix in (("action", "allowance-and-call"), ("poll", ":action_id")):
        method, path, guard, src = consume("/v1/agent/actions/" + suffix)
        fields[key] = f"{method} {path}"
        fields[key + "_guard"] = guard
        fields["action_source"] = rel(src)
    consume("/v1/wallet/send/:hash")
    check_keys(handlers, ())


def human_routes(fields):
    service = ROOT / "services/human/crates/layerx-human-service/src/server"
    backend = read(service / "backend.rs").split("fn operation_retired()")[1].split("\n    }")[0]
    fields["retired_status"] = re.search(r"status: (\d+)", backend)[1]
    fields.update({"retired_" + k: v for k, v in re.findall(r'(\w+): "([^"]+)"', backend)})
    rows = []
    for file in sorted((ROOT / "services/human/schema/human-api").glob("*.kvx")):
        for block in re.findall(r"^\[operation\.[^\]]+\]\n(.*?)(?=^\[|\Z)", read(file), re.M | re.S):
            op = dict(re.findall(r'^(\w+) = "([^"]+)"', block, re.M))
            if op.get("retired") == "true":
                status = f"Retired; {fields['retired_status']} `{fields['retired_code']}`"
                rows.append([op["method"], f"`{op['path']}`", status])
    fields["human"] = reviewed_table(["Method", "Upstream path", "Status"], rows)
    if not rows:
        raise ValueError("No retired operations in Human schema")


def discovery(fields, notes):
    routes = gateway("routes")
    rpc = gateway("rpc")
    path, prefix, method = re.search(
        r'if request.path == "([^"]+)" \|\| request.path.starts_with\("([^"]+)"\) \{\s*'
        r'if request.method != "(\w+)"', routes).groups()
    block = routes.split('if request.path == "' + path + '"')[1]
    catalogue = re.search(r'if method == "(\w+)" \{\s*let result = super::routes::rpc_catalogue', rpc)[1]
    if "authenticate_key(" not in block or "authenticate_key(" not in routes.split("fn rpc_catalogue(")[1].split("\n}")[0]:
        raise ValueError("Review discovery authentication")
    fields.update(health_error=re.search(r'json_response\(if result.is_ok\(\).*?else \{ (\d+) \}', routes)[1],
                  private_error=re.search(r'response\((\d+), "private_service"', routes)[1],
                  unknown_error=re.search(r'response\((\d+), "not_found"', routes)[1],
                  unavailable=re.search(r'response\((\d+), "route_unavailable"', routes)[1])
    requests = [f"`{method} {path}`", f"`{method} {prefix}{{service}}`", f"JSON-RPC `{catalogue}`"]
    fields["discovery"] = reviewed_table(["Hosted discovery request", "Authentication", "Response"],
                                        [[req, "Gateway API key", notes.pop("discovery." + key)] for req, key in
                                         zip(requests, ("catalogue", "service", "rpc"))])
    fields["rpc_path"], fields["rpc_method"], fields["media_type"] = re.search(
        r'if request.path != "(.*?)" .*?if request.method != "(\w+)".*?!media_type_is\(request, "(.*?)"\)',
        rpc, re.S).groups()
    fields["unknown_code"], fields["unknown_message"] = re.search(r'error\(&id, (-\d+), "([^"]+)"', rpc).groups()
    # The examples omit session setup and sequencer evidence, group account
    # reads together, and follow the same inference filter as schema_document.
    names = [m["name"] for m in json.loads(read(GATEWAY / "openrpc.json"))["methods"]]
    filtered = re.findall(r'"(\w+)"', rpc.split(".retain(|method|")[1].split("Some(")[1].split(")")[0])
    grouped = ["px_getAccount", "px_getBalances", "px_listAssets", "px_resolveAccount"]
    omitted = ["px_openSession", "pax_sequencerReceipt"]
    examples = ["px_register", "px_getHistory", "px_getUnifiedHistory", "px_getCommit", "px_getValidators",
                "px_getReceiptKeys", "px_getSequenceBatch", "px_requestFunds", "px_listHolderRecords",
                "px_getNetwork", "px_getCapabilities", catalogue]
    if sorted(names) != sorted(filtered + grouped + omitted + examples):
        raise ValueError("Review OpenRPC selection: " + str(set(names) ^ set(filtered + grouped + omitted + examples)))
    fields.update({name: name for name in names if name in examples})


def kernel_routes(fields, notes, kernel):
    production = gateway("lib").split("pub fn production_route")[1].split("\n}")[0]
    rows = []
    for method, path, variant in re.findall(r'\("(\w+)", "([^"]+)"\) => Ok\(ProductionRoute::(\w+)\)', production):
        rows.append([method, f"`{path}`", notes.pop("kernel." + variant)])
    method, prefix, size, variant = re.search(
        r'\("(\w+)", path\) => \{\s*let id = path.strip_prefix\("([^"]+)"\).*?'
        r'id.len\(\) == (\d+) .*?is_ascii_hexdigit\(\).*?Ok\(ProductionRoute::(\w+)\(', production, re.S).groups()
    receipt, = [r["path"] for r in kernel if r["path"].startswith(prefix) and r["method"] == method]
    fields["id_length"] = size
    rows.append([method, f"`{receipt}`", notes.pop("kernel." + variant)])
    if len(rows) != production.count("Ok(ProductionRoute::"):
        raise ValueError("Review production routes")
    fields["kernel"] = reviewed_table(["Method", "Hosted compatibility path", "Constraints"], rows)
    reads = gateway("public_reads")
    patterns = re.findall(r'^\s*\[("", [^\]]+)\] =>', reads.split("fn target(")[1].split("\n}")[0], re.M)
    def segment(token):
        return token.strip('"') if token.startswith('"') else "{" + token + "}"
    fields["reads"] = " and ".join("`" + "/".join(map(segment, p.split(", "))) + "`" for p in patterns)
    fields["read_method"] = re.search(r'Ok\(Some\(path\)\) => Some\(if request.method == "(\w+)"', reads)[1]


def request(row):
    return f"{row['method']} `{row['path']}`"


def catalogue_routes(fields, notes, cat):
    services = {s["id"]: [] for s in cat["services"]}
    if len(services) != len(cat["services"]):
        raise ValueError("Duplicate catalogue service")
    for route in cat["routes"]:
        services[route["service"]].append(route)
    # Historical catalogue rows are not the HTTP dispatch table. For
    # these owners show the real handler registrations instead. Reject
    # metadata outside their documented surfaces.
    families = {
        "explorer": ("/explorer",),
        "wallet-ui": ("/wallet",),
        "wallet-gateway": ("/v1/agent", "/v1/agents", "/v1/wallet"),
        "human": ("/v1", "/human/v1"),
        "program-registry": (fields["programs"],),
        "programs-runtime": (fields["programs"],),
        "paxeer-boundaries": (fields["old_rpc"], "eth_*", "net_*", "web3_*"),
    }
    for name, prefixes in families.items():
        for row in services[name]:
            if not any(row["path"] == p or row["path"].startswith(p + "/") for p in prefixes):
                raise ValueError(f"Unclassified {name} catalogue route: {row['path']}")
    empty = {s["id"] for s in cat["services"] if s["exposure"] == "private"} - {"paxeer-boundaries"}
    for name in empty | {"archive"}:
        if services[name]:
            raise ValueError(f"Review new {name} catalogue entries")
    # Group the owners by the audience in the review, independently of
    # deployment. Require every catalogue service to belong to one group.
    rows, seen = [], []
    for key in list(notes):
        if key.startswith("owners."):
            names = key.split(".", 1)[1].split(", ")
            seen.extend(names)
            rows.append([", ".join(names), notes.pop(key)])
    if sorted(seen) != sorted(services):
        raise ValueError(f"Review service groups: {set(seen) ^ set(services)}")
    fields["services"] = reviewed_table(["Owner or catalogue group", "Current role and route boundary"], rows)
    fields["denied"] = "\n".join(f"- `{d}`" for d in sorted(cat["denied_surfaces"]))
    retries, = {r["retries"] for r in cat["routes"] if r["proxy"]}
    fields["retries"] = count_word(retries)
    kernel_routes(fields, notes, services["kernel"])
    wallet_routes(fields, {(r["method"], r["path"]) for r in services["wallet-gateway"] if r["proxy"]})

    # For generic proxies show direct contracts and aliases separately.
    def proxy(name):
        rows = services[name]
        if not rows or not all(r["proxy"] for r in rows):
            raise ValueError(f"Review proxy admission for {name}")
        return rows

    def paths(rows):
        return [f"`{r['path']}`" for r in rows]

    gas = proxy("gas")
    aliases = {}
    for r in gas:
        if "upstream_path" in r:
            aliases.setdefault(r["path"], []).append(r["method"])
    verbs, = {tuple(v) for v in aliases.values()}
    fields["gas_verbs"] = " and ".join(verbs)
    fields["gas_first"], fields["gas_submit"], fields["gas_status"], fields["gas_retry"] = (f"`{p}`" for p in aliases)
    direct = [r for r in gas if "upstream_path" not in r]
    first, other = direct
    if first["method"] != other["method"]:
        raise ValueError("Review direct gas methods")
    fields["gas_direct"], fields["gas_other"] = request(first), paths([other])[0]
    hpx = proxy("hpx")
    gets = [r for r in hpx if r["method"] == "GET"]
    post, = [r for r in hpx if r["method"] != "GET"]
    fields.update(hpx_first=", ".join(paths(gets[:2])), hpx_more=", ".join(paths(gets[2:])),
                  hpx_method=gets[0]["method"], hpx_post=post["method"], hpx_register=post["path"])
    fields["hpx_prefix"], = {r["path"].removesuffix(r["upstream_path"]) for r in hpx}
    mirror, = proxy("mirror")
    fields["mirror"] = request(mirror)
    search = proxy("search-web")
    fields["search_method"], = {r["method"] for r in search}
    fields["search"] = ", ".join(paths(search[:-1])) + " and " + paths(search)[-1]
    ramp = proxy("ramp")
    direct = [request(r) for r in ramp if "upstream_path" not in r]
    fields["ramp"] = ", ".join(direct[:-1]) + " and " + direct[-1]
    aliases = [r for r in ramp if "upstream_path" in r]
    fields["ramp_prefix"], = {r["path"].rsplit("/", 1)[0] + "/" for r in aliases if "{" not in r["path"]}
    ready, = [r for r in aliases if r["upstream_path"] not in {d["path"] for d in ramp}]
    fields.update(ramp_ready=request(ready), ready_upstream=ready["upstream_path"])
    for service, groups in (("interop", ("adapters", "http", "mcp", "a2a", "operations", "migration")),
                            ("webhooks-dashboard", ("dashboard", "webhooks"))):
        families = {}
        for r in proxy(service):
            families.setdefault(r["path"].split("/")[2], []).append(r)
        for key in groups:
            family = families.pop(key)
            if key in ("operations", "adapters"):
                row, = family
                fields[key] = row["path"]
            else:
                fields[key], = {"/".join(r["path"].split("/")[:3]) + "/" for r in family}
        check_keys(families, ())
    public, = [r for r in proxy("webhooks-dashboard") if r["authentication"] == "public"]
    fields["scheme"] = request(public)
    fields["mcp_method"], = {r["method"] for r in services["mcp-a2a"] if not r["path"].startswith("/")}
    fields["bridge"], = [r["path"] for r in services["bridge"]]
    fields["markets"], = {r["path"] for r in services["markets"]}
    fields["markets_count"] = count_word(len(services["markets"]))
    fields["legacy_ws"] = "/".join(paths([r for r in services["kernel"] if r["path"].startswith("lx_")]))
    fields["indexer"] = " and ".join(paths(services["indexer"]))
    agent, = proxy("agentd")
    check_keys([agent["path"]], re.findall(r'const AGENT_RPC_PATH: &str = "(.*?)"', gateway("routes")))
    fields["agent"] = request(agent)
    fields["human_page"], fields["human_api"], fields["human_assets"] = (
        "/".join(r["method"] for r in services["human-web"] if r["path"] == path) + " `" + path + "`"
        for path in dict.fromkeys(r["path"] for r in services["human-web"]))
    fields["human_assets"] = fields["human_assets"].replace(" `", " assets under\n`").replace("{asset}", "")


def gateway_settings(fields):
    proxy = gateway("explorer_proxy")
    ui = gateway("ui_proxy")
    routes = gateway("routes")
    main = gateway("main")
    fields.update({name: duration for name, duration in re.findall(
        r'const (\w+_TIMEOUT): Duration = Duration::from_secs\((\d+)\)', gateway("http"))})
    fields.update({name: name for name in re.findall(r'var(?:_os)?\("(LAYERX_GATEWAY_\w+)"', ui + routes)})
    fields["csrf"] = re.search(r'\.get\("([^"]+csrf[^"]+)"\)', proxy)[1]
    fields["cookie"] = re.search(r'push_str\("; Path=([^"]+)"', proxy)[1]
    fields["capabilities"] = " and ".join(f"`{k}`" for k in re.findall(r'capabilities.remove\("(\w+)"\)', proxy))
    fields["hash_prefix"] = re.search(r'got.strip_prefix\("([^"]+)"\)', proxy)[1]
    fields["next_data"] = re.search(r'path.strip_prefix\("([^"]+/_next/data/)"\)', ui)[1]
    fields["next_static"] = re.search(r'"(' + fields["cookie"] + r'/_next/static/)"', ui)[1]
    for status, error in re.findall(r'response\((\d+), "(explorer_\w+)"', proxy):
        fields[error] = status
    fields["wrong_method"], fields["unknown_route"] = re.search(
        r'if ROUTES.iter\(\).*?\{\s*(\d+)\s*\} else \{\s*(\d+)\s*\},\s*"explorer_route_not_admitted"', proxy, re.S).groups()
    fields["mcp_path"] = re.search(r'== "([^"]+)" \{\s*return Some\(mcp_route', routes)[1]
    limit = int(re.search(r'AGENT_RPC_MAX_BODY: usize = ([\d_]+)', routes)[1])
    fields["agent_limit"] = f"{limit / (1024 ** 2):g}"
    retired = main.split("public_reads::bind_client(")[0].rsplit("let path =", 1)[1]
    fields["old_rpc"], fields["activities"], fields["programs"] = re.findall(r'path == "([^"]+)"', retired)
    fields["refused"], fields["refusal"] = re.search(r'response\((\d+), "(\w+)"', retired).groups()
    fields["identity"] = " and ".join(f"`{h}`" for h in re.findall(
        r'headers.contains_key\("([^"]+)"\)', main.split("public_reads::bind_client(")[1].split("untrusted_identity_header")[0]))
    # Operational GETs in the main dispatch arm, excluding internal paths.
    block = main.split("public_reads::bind_client(")[1].split("manage_keys(")[0]
    ops = [(method, path) for method, path in re.findall(
        r'if request.method == "(\w+)" && request.path == "([^"]+)"', block) if not path.startswith("/internal/")]
    fields["ops_method"], = {method for method, _ in ops}
    paths = [f"`{p}`" for _, p in sorted(ops, key=lambda row: row[1].endswith("metrics"))]
    fields["ops"] = ", ".join(paths[:-1]) + " and " + paths[-1]


def gen_routes():
    parts = re.split(r"\n<!-- ([\w., -]+) -->\n", read(PAGES / "routes.md"))
    notes = {k: v.strip() for k, v in zip(parts[1::2], parts[2::2])}
    cat = json.loads(read(ROOT / "tools/paxeer-x/route-catalogue.json"))
    fields = chain_fields()
    fields["schema"] = cat["schema"]
    check_keys(re.findall(r"^### ([\w-]+)$", parts[0], re.M), [s["id"] for s in cat["services"]])
    namespaces = sorted({ns for _, _, regs in rpc_servers() for ns, _ in regs})
    namespaces.remove("test")
    names = [f"`{n}`" for n in namespaces]
    fields["namespaces"] = ", ".join(names[:-2]) + ",\n" + " and ".join(names[-2:])
    discovery(fields, notes)
    gateway_settings(fields)
    catalogue_routes(fields, notes, cat)
    frontend_pages(fields, explorer_routes(fields), notes)
    human_routes(fields)
    check_keys(notes, ())
    # Table notes may themselves refer to source fields.
    def expand(text):
        return re.sub(r"{{([\w.]+)}}", lambda m: str(fields[m[1]]), text)
    return "routes.md", expand(expand(parts[0])).rstrip() + "\n"


# EVM JSON-RPC --------------------------------------------------------------

CTOR = re.compile(r"func ([Nn]ew\w+)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\(?\*?(\w+)[^{\n]*\{")
METHOD = re.compile(r"^func \((?:\w+ )?\*?(\w+)\) ([A-Z]\w*)\(([^)]*)\)\s*(.*?)\s*\{(?:\s|$)", re.M)
STRUCT = re.compile(r"^type (\w+) struct \{\n(.*?)^\}", re.M | re.S)


def chain_fields():
    chain = json.loads(read(ROOT / "tools/paxeer-x/route-catalogue.json"))["chain_id"]
    return dict(chain=chain, chain_hex=hex(chain))


def rpc_servers():
    server = read(ROOT / "rpc/server.go")
    for transport, name in (("HTTP", "HTTP"), ("WS", "WebSocket")):
        body = server.split(f"func NewEVM{name}Server(", 1)[1].split("\n}", 1)[0]
        registrations = re.findall(r'Namespace:\s*"(\w+)",\s*Service:\s*(&?\w+)', body)
        if not registrations or len(registrations) != body.count("Namespace:"):
            raise ValueError(f"Unrecognized {transport} RPC registrations")
        yield transport, body, registrations


def rpc_methods():
    ctors, methods, embeds = {}, {}, {}
    for src in go_sources(ROOT / "rpc"):
        text = read(src)
        ctors.update(CTOR.findall(text))
        for typ, name, params, result in METHOD.findall(text):
            methods.setdefault(typ, {})[name] = (typ, params, result.strip(), rel(src))
        for typ, body in STRUCT.findall(text):
            embeds[typ] = re.findall(r"^\t\*?(\w+)[ \t]*$", body, re.M)

    def all_methods(typ):
        found = {}
        for parent in embeds.get(typ, []):
            found.update(all_methods(parent))
        found.update(methods.get(typ, {}))
        return found

    calls, subscriptions, rejected = {}, {}, {}
    for transport, body, registrations in rpc_servers():
        variables = dict(re.findall(r"(\w+)(?:, \w+)? :?= ([Nn]ew\w+)\(", body))
        types = dict(re.findall(r"\b(\w+)\s*:?=\s*&(\w+)\s*\{", body))
        types.update(re.findall(r"(\w+) := func\([^)]*\)\s*\*(\w+)\s*\{", body))
        for ns, expr in registrations:
            typ = (expr[1:] if expr.startswith("&") else
                   types.get(expr) or ctors.get(variables.get(expr, expr)))
            exported = all_methods(typ)
            if not exported:
                raise ValueError(f"rpc: no exported methods found for {expr}")
            for name, (owner, params, result, src) in exported.items():
                # rpc/served_methods.go newCallback and geth's isPubSub.
                out = [p.split()[-1] for p in result.strip("()").split(",") if p.strip()]
                if len(out) > 2 or (len(out) == 2 and (out[0] == "error" or out[1] != "error")):
                    rejected[f"{typ}.{name}"] = result
                    continue
                selector = name[0].lower() + name[1:]
                args = [a.strip() for a in params.split(",") if a.strip()]
                if (args and args[0].endswith("context.Context") and len(out) == 2
                        and out[0].lstrip("*") in ("rpc.Subscription", "ethrpc.Subscription")):
                    if transport == "WS":
                        if ns != "eth":
                            raise ValueError(f"Review subscription namespace {ns}")
                        subscriptions[selector] = (args[1:], typ, src)
                    continue
                # For a private wrapper show the exported declaring service
                # on promoted methods, and identify the wrapper on overrides.
                label = typ
                if typ[0].islower() and embeds.get(typ):
                    label = owner if owner != typ else f"{typ} (embeds {', '.join(embeds[typ])})"
                method = f"{ns}_{selector}"
                service, path, transports = calls.setdefault(method, (label, src, []))
                if (service, path) != (label, src) or transport in transports:
                    raise ValueError(f"Conflicting registrations for {method}")
                transports.append(transport)
    return calls, subscriptions, rejected


# The review covers inference but leaves the oracle and pool reads out.
# No transport or callback rule distinguishes them. Do not exclude whole
# services, so additions on either receiver still appear in the catalogue.
RPC_LEFT_OUT = {"px_getOracleRound", "px_getOracleRounds", "px_getPool", "px_getPools", "px_quotePool"}


def gen_rpc():
    calls, subscriptions, rejected = rpc_methods()
    check_keys(RPC_LEFT_OUT, calls)
    rpc = ROOT / "rpc"
    config = read(rpc / "config/config.go")
    legacy = read(rpc / "pax_legacy.go")
    receipt = read(rpc / "sequencer_receipt.go")
    gated = re.findall(r'"(\w+)":\s*\{\}', legacy.split("var paxLegacyGatedMethods")[1].split("\n}")[0])
    defaults = re.findall(r'"(\w+)"', config.split("EnabledLegacyPaxApis: []string{")[1].split("}")[0])
    check_keys(gated, calls)
    check_keys(defaults, gated)
    fields = chain_fields()
    fields.update({"key_" + k: v for k, v in re.findall(r'(\w+)\s+[\[\]\w]+ `mapstructure:"(\w+)"', config)})
    fields.update(dict(re.findall(r'(\w+):\s*(true|false),', config)))
    fields.update(dict(re.findall(r'(\w+)\s+Rung = "(\w+)"', receipt)))
    fields.update(legacy_count=len(gated),
                  default_calls=words([f"`{m}`" for m in defaults]).replace(", and ", ", and\n  "),
                  helper_result=rejected["DebugAPI.AsRawJSON"],
                  legacy_header=re.search(r'PaxLegacyDeprecationHTTPHeader\s*=\s*"([^"]+)"', legacy)[1],
                  legacy_data=re.search(r'ErrorData\(\) interface\{\} \{\s*return "([^"]+)"', legacy)[1],
                  legacy_code=re.search(r'paxLegacyNotEnabled\s*=\s*(-?\d+)', read(rpc / "pax_legacy_http.go"))[1],
                  receipt_code=re.search(r'sequencerNotServedCode\s*=\s*(-?\d+)', receipt)[1])
    hosted = re.search(r'&pxError\{(-?\d+), "Hosted [^"]+", .*?"code": "(\w+)"', read(rpc / "px_account.go"))
    chain = re.search(r'&pxError\{(-?\d+), "([^"]+)"', read(rpc / "px_kernel.go"))
    fields.update(hosted_code=hosted[1], hosted_data=hosted[2], read_code=chain[1], read_message=chain[2],
                  keys_error=re.search(r'pxChainUnavailable\("(\w+)"', receipt)[1])
    tags = re.findall(r'json:"(\w+)"', dict(STRUCT.findall(receipt))["ReceiptKey"])
    fields["key_fields"] = words([f"`{t}`" for t in tags]).replace(", and ", ", and\n")

    by_ns = {}
    for method, (typ, src, transports) in sorted(calls.items()):
        if method in RPC_LEFT_OUT:
            continue
        ns = method.split("_", 1)[0]
        label = ", ".join(transports) + (" (opt-in, non-live only)" if ns == "test" else "")
        by_ns.setdefault(ns, []).append([f"`{method}`", label, typ, f"`{src}`"])
    sections = []
    for ns in sorted(by_ns):
        sections.append(f"## {ns}\n\n" + table(["Method", "Transport", "Service type", "Source"], by_ns[ns]))
        if ns == "px":
            sections.append("{{px}}\n")
    rows = []
    # Keep selectors from the subscription service first, in declaration order.
    for selector, (args, typ, src) in sorted(subscriptions.items(), key=lambda item: item[1][1] != "SubscriptionAPI"):
        params = [f'"{selector}"']
        optional = []
        for arg in args:
            name, kind = arg.split()
            params.append(name)
            if kind.startswith("*"):
                optional.append(f" ({name} is optional)")
        rows.append([f"`{selector}`", "`[" + ", ".join(params) + "]`" + "".join(optional), typ, f"`{src}`"])
    fields["subscriptions"] = table(["Selector", "Parameters", "Service type", "Source"], rows)
    name = "rpc.md"
    template, px = read(PAGES / name).split("\n<!-- px -->\n")
    check_keys(["px"], by_ns)
    check_keys(re.findall(r"\b(?:eth|pax2?|px|debug)_\w+", template + px),
               set(calls) | {"eth_subscribe", "eth_unsubscribe", "eth_subscription"})
    text = template.replace("{{methods}}", "\n".join(sections).rstrip()).replace("{{px}}", px.strip())
    check_keys(["newHeads", "newPendingTransactions"], subscriptions)
    return name, re.sub(r"{{(\w+)}}", lambda m: str(fields[m[1]]).rstrip(), text)


# Precompiles ---------------------------------------------------------------

def abi_signature(entry):
    def types(items):
        parts = []
        for item in items or []:
            typ = item["type"]
            if typ.startswith("tuple"):
                typ = f"({types(item['components'])})" + typ[len("tuple"):]
            indexed = " indexed" if item.get("indexed") else ""
            parts.append(f"{typ}{indexed} {item.get('name', '')}".strip())
        return ", ".join(parts)
    sig = f"{entry.get('name', entry['type'])}({types(entry.get('inputs'))})"
    if entry.get("outputs"):
        sig += f" returns ({types(entry['outputs'])})"
    return sig


def reviewed_table(headers, rows):
    return table(headers, rows).replace("|" + "---|" * len(headers),
                                       "| " + " | ".join(["---"] * len(headers)) + " |", 1).rstrip()


def abi_inventory():
    root = ROOT / "precompiles"
    abis = {}
    for path in sorted(set(root.glob("*/*abi*.json")) | set(root.glob("*/abi/*.json"))):
        pkg = path.parent.parent if path.parent.name == "abi" else path.parent
        abis[rel(path)] = (pkg.name, path.name, json.loads(read(path)))
    for src in sorted((root / "layerxagent").glob("*/*.go")):
        if not src.name.endswith("_test.go"):
            for raw in re.findall(r"\babiJSON\s*=\s*`([^`]*)`", read(src)):
                name = src.parent.relative_to(root).as_posix()
                abis[rel(src) + ":abiJSON"] = (name, "abiJSON", json.loads(raw))
    return abis


def endpoints(packages, setup):
    root = ROOT / "precompiles"
    imports = re.findall(r'^\s*(?:(\w+)\s+)?"([^"]+)"', setup, re.M)
    address = re.compile(r'(\w*Address)\s*=\s*(?:\w+\.HexToAddress\()?"(0x[0-9a-fA-F]{40})"')
    fixed = {}
    for name in sorted(packages - {"spot", "common"}):
        pkg = root / name
        text = "\n".join(read(src) for src in go_sources(pkg))
        module = "\n".join(read(src) for src in go_sources(ROOT / "modules" / name / "types"))
        constants = dict(address.findall(module + "\n" + text))
        for local, target in re.findall(r'\b(\w*Address)\s*=\s*types\.(\w*Address)\b', text):
            if target in constants:
                constants[local] = constants[target]
        refs = set(re.findall(
            r'(?:\baddress:\s*|\bRegisterMergeConstructor\(\s*)'
            r'\w+\.HexToAddress\(\s*(?:types\.)?(\w*Address)\s*\)', text))
        refs.update(re.findall(r'RegisterMergeConstructor\((\w*Address),', text))
        for alias, path in imports:
            if path.endswith("/precompiles/" + name):
                qualifier = alias or path.rsplit("/", 1)[1]
                refs.update(re.findall(r'\becommon\.HexToAddress\(' + qualifier + r'\.(\w*Address)\)', setup))
        if name == "pmmmath":
            refs.add("PmmMathAddress")
        if len(refs) != 1:
            raise ValueError(f"Ambiguous endpoint for {name}: {sorted(refs)}")
        fixed[name] = constants[refs.pop()]
    keys = dict(address.findall(read(ROOT / "modules/spot/types/keys.go")))
    rails = {name: keys[key] for name, key in re.findall(
        r'PrecompileNamesToInfo\["(spot_\w+)"\].*?HexToAddress\(spottypes\.(\w+)\)', setup)}
    return fixed, rails


def count_word(n):
    small = "zero one two three four five six seven eight nine".split()
    return small[n] if n < len(small) else str(n)


def activation_fields(abis, setup):
    root = ROOT / "precompiles"
    pmm = read(root / "pmmmath/pmmmath.go")
    view = read(root / "pricefeed/pricefeed.go")
    synthetic = read(ROOT / "modules/evm/keeper/synthetic_receipts.go")
    fields = chain_fields()
    for key, file, symbol in (("fork", "node/upgrades.go", "ActivationUpgrade"),
                              ("venues", "node/upgrades_v6120.go", "V6120Upgrade"),
                              ("merge", "precompiles/common/precompiles.go", "MergeUpgrade"),
                              ("delete", "node/upgrades.go", "AnchorStoreDeleteUpgrade")):
        fields[key] = re.search(r"const " + symbol + r'\s*=\s*"([^"]+)"', read(ROOT / file))[1]
    fields["goal2"] = re.search(r'const GOAL2_PLAN_NAME = "([^"]+)"', setup)[1]
    fields["reserved1"], fields["reserved2"] = re.search(
        r"(0x\w+) and (0x\w+) carry no code", read(root / "spot/spot.go")).groups()
    fields["pmm_version"] = re.search(r"contract ([\d.]+)\.", read(root / "pmmmath/README.md"))[1]
    fields["batch"] = re.search(r"len\(ids\) > (\d+)", read(root / "pricefeed/views_v2.go"))[1]
    for key, src, symbol in (("pmm_gas", pmm, "BaseGas"), ("pmm_byte", pmm, "GasPerByte"),
                             ("view_gas", view, "ViewBaseGas"), ("view_byte", view, "GasPerByte")):
        fields[key] = format(int(re.search(symbol + r"\s+uint64 = (\d+)", src)[1]), ",")
    fields["kind"] = re.search(r"SyntheticReceiptPricefeedAggregate SyntheticReceiptKind = (\d+)", synthetic)[1]
    fields["tag"] = re.search(r'case SyntheticReceiptPricefeedAggregate:\s*return "([^"]+)"', synthetic)[1]
    fields["index"] = re.search(r'kind == SyntheticReceiptPricefeedAggregate \{\s*return math\.([^\n]+)', synthetic)[1]
    fields["oracle_error"] = re.search(r'ErrOraclePrecompileRetired = errors.New\("([^"]+)"', read(root / "oracle/oracle.go"))[1]
    exchange = read(ROOT / "modules/layerxexchange/types/errors.go")
    fields["exchange_code"] = re.search(r"ErrRetired\s+= sdkerrors.Register\(\w+, (\d+)", exchange)[1]
    fields["exchange_error"] = re.search(r'CodeRetired\s+= "(\w+)"', exchange)[1]
    fields["grant_code"], fields["grant_error"] = re.search(
        r'ErrNoPayerGrant\s+= sdkerrors.Register\(\w+, (\d+), "(\w+)"',
        read(ROOT / "modules/layerxledger/types/errors.go")).groups()
    fields["disabled"] = re.search(r'return LXPRevert\("(\w+)"', read(root / "common/retire.go"))[1]
    fields["disabled_message"] = dict(re.findall(r'code: "(\w+)", message: "([^"]+)"',
                                                 read(root / "common/lxp_errors.go")))[fields["disabled"]]
    role_names = dict(re.findall(r'(Role\w+)\s+= "(\w+)"', read(ROOT / "modules/launchpad/types/genesis.go")))
    order = read(root / "launchpad/run.go").split("var directCallRoles = []string{")[1].split("}")[0]
    fields["precedence"] = ", ".join(role_names[k] for k in re.findall(r"types\.(Role\w+)", order))
    retired = re.search(r'error (Retired)\((\w+)\);', read(root / "launchpad/Launchpad.sol"))
    argument = re.search(r'func retiredRuntime\((\w+) ', read(root / "launchpad/retired.go"))[1]
    fields["retired_call"] = f"{retired[1]}({retired[2]} {argument})"

    def entries(key):
        return abis["precompiles/" + key][2]

    def functions(key):
        return [e["name"] for e in entries(key) if e["type"] == "function"]

    calls = functions("pmmmath/abi/abi.json")
    fields["pmm_calls"] = ", ".join(f"`{n}`" for n in calls[:-1]) + f" and\n`{calls[-1]}`"
    base = functions("pricefeed/abi/abi.json")
    fields["v2_calls"] = " and ".join(f"`{n}`" for n in functions("pricefeed/abi/abi_v2.json") if n not in base)
    for key, names in (("perps/abi/abi.json", ["getOrder", "getPosition"]),
                       ("layerxprograms/abi.json", ["quoteCallFee", "getValueAccount"])):
        methods = {e["name"]: e for e in entries(key) if e["type"] == "function"}
        for name in names:
            method = methods[name]
            fields[name] = name + "(" + ",".join(i["type"] for i in method["inputs"]) + ")"
            fields[name + "_result"] = abi_signature(method).split(" returns ")[1]
    event = next(e for e in entries("xweb/abi.json") if e.get("name") == "XWebProgramRequested")
    fields["request_schema"] = abi_signature(event).removeprefix(event["name"])
    share = next(e for e in entries("spot/abi/vault.json") if e.get("name") == "shareTokens")
    token = re.search(r'func .* ShareDenom\((\w+) ', read(ROOT / "modules/spot/keeper/shares.go"))[1]
    arg, = share["inputs"]
    fields["share_call"] = f"{share['name']}({arg['type']} {arg.get('name') or token})"
    check_keys(["payExact", "issueGrant", "revokeGrant", "draw", "getPayerGrant"], functions("layerxledger/abi.json"))
    check_keys(["budgetPull"], functions("layerxpay/abi.json"))
    return fields


def solidity_interfaces(notes):
    out = []
    for sol in sorted((ROOT / "contracts/src/precompiles").glob("*.sol")):
        text = re.sub(r"//[^\n]*|/\*.*?\*/", "", read(sol), flags=re.S)
        out.append(f"### {sol.stem}\n\nSource: [{sol.name}](../../{rel(sol)}).\n\n")
        if sol.stem in notes:
            out.append(notes.pop(sol.stem) + "\n\n")
        for name, params, tail in re.findall(r"function\s+(\w+)\s*\(([^)]*)\)([^;{]*)[;{]", text):
            p, t = " ".join(params.split()), " ".join(tail.split())
            # The review pads the long, multiline unified-account return list.
            if name == "getUnifiedAccount":
                t = t.replace("returns (", "returns ( ").removesuffix(")") + " )"
            out.append(f"- `{name}({p}){(' ' + t) if t else ''}`\n")
        for const, addr in re.findall(r"constant\s+(\w+)\s*=\s*(0x[0-9a-fA-F]{40})", text):
            out.append(f"- constant `{const}` = `{addr}`\n")
        out.append("\n")
    return "".join(out).rstrip()


def abi_blocks(entries):
    blocks = []
    for kind in ("function", "event", "error"):
        # Several role files declare the same custom error twice.
        lines = set()
        for entry in entries:
            if entry["type"] == kind:
                mut = entry.get("stateMutability") if kind == "function" else None
                lines.add(f"- `{abi_signature(entry)}`" + (f" `{mut}`" if mut else ""))
        if lines:
            blocks.append(f"### {kind.capitalize()}s\n\n" + "\n".join(sorted(lines)))
    return "\n\n".join(blocks)


# The table covers the direct/role ABIs and the original venue versions.
# Goal 2 additions have their own appendix. Perps V2 fragments, the separate
# chain launch extension and the historical Solidity share are outside it.
ABI_EXTENSIONS = {"launchpad/abi/ChainLaunch.json", "perps/abi/lease.json", "perps/abi/pull.json",
                  "spot/abi/share-solidity.json", "pmmmath/abi/abi.json", "pricefeed/abi/abi_v2.json"}


def gen_precompiles():
    parts = re.split(r"\n<!-- (\w+) -->\n", read(PAGES / "precompiles.md"))
    notes = {k: v.strip() for k, v in zip(parts[1::2], parts[2::2])}
    abis = abi_inventory()
    setup = read(ROOT / "precompiles/setup.go")
    fields = activation_fields(abis, setup)
    fixed, rails = endpoints({name for name, _, _ in abis.values()}, setup)
    for name, address in fixed.items():
        key = "aggregator" if name == "layerxagent/oracle" else name.split("/")[-1]
        fields["address." + key] = address
        fields["short." + key] = "0x" + address[-4:]
    merge = set(re.findall(r'HexToAddress\("(0x\w+)"\)', setup.split("var MergeAddressTable")[1].split("\n}")[0]))
    check_keys(merge, fixed.values())
    agents = [k for k in fixed if k.startswith("layerxagent/")]
    fields.update(rail_count=count_word(len(rails)), agent_count=count_word(len(agents)),
                  construct_count=count_word(len(merge) - len(agents)))
    roles = re.findall(r'"(\w+)"', read(ROOT / "precompiles/launchpad/abi.go").split("var roles = []string{")[1].split("}")[0])
    check_keys(fields["precedence"].split(", "), roles)
    check_keys(["precompiles/" + path for path in ABI_EXTENSIONS], abis)
    retained = {"layerxanchor", "layerxcustody", "layerxverify", "oracle"}
    check_keys(retained, fixed)
    rows, sections, used, rail_files = [], [], set(), {}
    for src, (name, filename, entries) in abis.items():
        if src.removeprefix("precompiles/") in ABI_EXTENSIONS:
            continue
        stem = Path(filename).stem
        key = name
        if name == "common" and filename == "erc20_abi.json":
            dest, status = "Contract-specific", "ERC20 template; no fixed endpoint"
        elif name == "distribution" and filename == "staking_abi.json":
            key, dest = "staking_helper", "Test helper; use staking `{{short.staking}}`"
            status = "Not served at distribution `{{short.distribution}}`"
        elif name == "launchpad" and stem in roles:
            if stem == "SidioraERC20":
                key, dest, status = "token", "Deployment-specific token", "Nested token ABI"
            else:
                key, dest, status = "role", f"Registered {stem} surface", "Role ABI; resolve surface from state"
        elif name == "spot":
            if stem == "share":
                key, dest, status = "share", "Dynamic native ERC20 pointer", "Native ERC20 pointer ABI"
            else:
                rail = "spot_" + stem
                rail_files[rail] = filename
                key, dest, status = "rail", f"`{rails[rail]}`", "Single rail, gated by `{{venues}}`"
        else:
            if filename not in ("abi.json", "abiJSON"):
                raise ValueError(f"Review ABI destination for {src}")
            dest = f"`{fixed[name]}`"
            if fixed[name] in merge:
                key = name if name in notes else "merge"
                status = "Merge-gated (`{{merge}}`)"
            elif name in retained:
                status = "Retained ABI; retirement rules above"
            elif name == "layerxexchange":
                status = "Historical; replaced by perps at `{{venues}}`"
            elif name == "launchpad":
                status = "Direct ABI; generation 2 from `{{venues}}`"
            elif name in ("perps", "pricefeed"):
                status = "Selected from `{{venues}}`"
            else:
                status = "Registered; subject to module checks"
        link = f"[`{src}`](../../{src.split(':')[0]})"
        rows.append([name, link, dest, sum(e["type"] == "function" for e in entries), status])
        sec = f"## {name} (`{filename}`)\n\nSource: {link}.\n\nDestination: {dest}.\n\n"
        if key in notes:
            used.add(key)
            sec += notes[key].replace("{{role}}", stem) + "\n\n"
        sections.append(sec + abi_blocks(entries))
    fields["interfaces"] = solidity_interfaces(notes)
    check_keys(notes, used)
    check_keys(["precompiles/launchpad/abi/" + n + ".json" for n in roles], abis)
    fields["rails"] = "\n".join(f"| `{rail_files[n]}` (`{n}`) | `{a}` |" for n, a in rails.items())
    fields["summary"] = reviewed_table(["Precompile", "ABI", "Destination", "Functions", "Availability / selection"], rows)
    fields["sections"] = "\n\n".join(sections)
    text = re.sub(r"{{(sections|summary|interfaces)}}", lambda m: fields[m[1]], parts[0])
    return "precompiles.md", re.sub(r"{{([\w.]+)}}", lambda m: str(fields[m[1]]), text).rstrip() + "\n"


# Chain modules -------------------------------------------------------------

def struct_fields(body):
    fields = []
    for line in body.splitlines():
        m = re.match(r"^\t([A-Z]\w*)\s+(\S+)\s*(`.*`)?", line)
        if not m or m.group(1).startswith("XXX_"):
            continue
        tag = m.group(3) or ""
        j = re.search(r'json:"([^",]+)', tag)
        fields.append((j.group(1) if j else m.group(1), m.group(2)))
    return fields


def gen_chain_modules():
    labels = {"layerxanchor": "historical", "layerxcustody": "historical",
              "sequencer": "block-only message"}
    name = "chain-modules.md"
    parts = re.split(r"\n<!-- ([\w.]+) -->\n", read(PAGES / name))
    notes = dict(zip(parts[1::2], parts[2::2]))
    modules = sorted(p for p in (ROOT / "modules").iterdir() if p.is_dir())
    check_keys(labels, [m.name for m in modules])
    check_keys(notes, [prefix + m.name for m in modules for prefix in ("", "after.")])
    rows = []
    sections = []
    for mod in modules:
        types_dir = mod / "types"
        srcs = go_sources(types_dir) if types_dir.is_dir() else []
        params, msgs, props = [], set(), set()
        for src in srcs:
            text = read(src)
            for name, body in STRUCT.findall(text):
                if name == "Params" and not params:
                    params = struct_fields(body)
                if name.startswith("Msg") and not name.endswith("Response") and name != "Msg":
                    msgs.add(name)
            props.update(re.findall(r'ProposalType\w*\s*=\s*"(\w+)"', text))
        label = mod.name
        if label in labels:
            label = f"[{label}](#{label}) ({labels[label]})"
        rows.append([label, len(params), len(msgs), ", ".join(sorted(props)) or "-"])
        sec = [f"\n## {mod.name}\n\n"]
        if mod.name in notes:
            sec.append(notes[mod.name].strip() + "\n\n")
        if params:
            sec.append("### Parameters\n\n" + table(["Field", "Go type"], [[f"`{n}`", f"`{t}`"] for n, t in params]) + "\n")
        if msgs:
            sec.append("### Messages\n\n" + "".join(f"- `{m}`\n" for m in sorted(msgs)) + "\n")
        if props:
            sec.append("### Proposal types\n\n" + "".join(f"- `{p}`\n" for p in sorted(props)) + "\n")
        if not (params or msgs or props):
            sec.append("No parameters, messages or proposal types declared in `types/`.\n")
        after = notes.get("after." + mod.name)
        if after:
            sec.append(("\n" if not (params or msgs or props) else "") + after.strip() + "\n")
        sections.append("".join(sec))
    summary = table(["Module", "Params", "Messages", "Proposal types"], rows)
    return "chain-modules.md", parts[0].replace("{{summary}}", summary.rstrip()).replace(
        "{{sections}}", "".join(sections).strip())


# Kernel modules ------------------------------------------------------------

def c_enum_values():
    values = {}
    for header in (ROOT / "include/layerx").glob("*.h"):
        text = read(header)
        for name, value in re.findall(r"\b((?:LX|LXP)_[A-Z0-9_]+)\s*=\s*([^,\n}]+)", text):
            values.setdefault(name, value.strip())
        for name, value in re.findall(r"^#define ((?:LX|LXP)_[A-Z0-9_]+)[ \t]+([^\n]+)", text, re.M):
            values.setdefault(name, value.strip())
    return values


def gen_kernel_modules():
    values = c_enum_values()
    iface = re.compile(r"(LXP_MODULE_[A-Z]+),\s*(\w+),\s*\"(\w+)\",\s*(\w+)", re.S)
    out = []
    mods = []
    for src in sorted((ROOT / "src/modules").rglob("*.c")):
        text = read(src)
        for mid, abi, name, table_name in iface.findall(text):
            arr = re.search(r"\b" + re.escape(table_name) + r"\[\]\s*=\s*\{(.*?)\}", text, re.S)
            acts = re.findall(r"\b(LX\w+)\b", arr.group(1)) if arr else []
            mods.append((values.get(mid, "?"), name, mid, values.get(abi, abi.rstrip("Uu")), rel(src), acts))
    mods.sort(key=lambda m: (int(m[0]) if m[0].isdigit() else 999, m[1]))
    rows = [[i, n, a, len(acts), f"`{s}`"] for i, n, _, a, s, acts in mods]
    bridge_sources = sorted((ROOT / "src/modules/bridge").glob("*.c"))
    rows.append([values["LXP_MODULE_BRIDGE"], "bridge", "-", "-",
                 "No interface registration; " + ", ".join(f"`{rel(s)}`" for s in bridge_sources)])
    rows.sort(key=lambda row: (int(row[0]) if row[0].isdigit() else 999, row[1]))
    out.append("\n## Summary\n\n" + table(["Id", "Module", "ABI version", "Activity types", "Registration / sources"], rows))
    for i, name, mid, abi, src, acts in mods:
        out.append(f"\n## {name} (`{mid}` = {i})\n\n")
        if acts:
            out.append(table(["Activity type", "Value"], [[f"`{a}`", f"`{values.get(a, '?')}`"] for a in acts]))
        else:
            out.append("No activity types registered.\n")
    return render("kernel-modules.md", inventory="".join(out).lstrip())


# SDK surfaces --------------------------------------------------------------

TS_DECL = re.compile(r"^export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?"
                     r"(function\*?|class|const|let|interface|type|enum)\s+(\w+)", re.M)


def ts_exports(path, seen):
    if path in seen or not path.exists():
        return []
    seen.add(path)
    text = read(path)
    found = [(kind.rstrip("*"), name, rel(path)) for kind, name in TS_DECL.findall(text)]
    for name in re.findall(r"^export \* as (\w+) from", text, re.M):
        found.append(("namespace re-export", name, rel(path)))
    for type_only, names, spec in re.findall(
            r'^export\s+(type\s+)?\{([^}]*)\}(?: from "([^"]+)")?', text, re.M):
        # Resolve named barrel exports to their declarations. Keep secondary
        # type-only and generated re-exports at their public forwarding site.
        definitions = {}
        if spec.startswith("./") and "/" not in spec[2:] and (not type_only or path.name == "index.ts"):
            target = (path.parent / spec).with_suffix(".ts")
            definitions = {n: (k, rel(target)) for k, n in TS_DECL.findall(read(target))}
        for item in names.split(","):
            if item.strip():
                original, _, alias = item.strip().partition(" as ")
                kind, src = definitions.get(original, ("re-export", rel(path)))
                found.append((kind, alias or original, src))
    for spec in re.findall(r"^export \* from \"(\.[^\"]+)\"", text, re.M):
        target = (path.parent / spec).resolve()
        target = target.with_suffix(".ts") if target.suffix == ".js" else target
        found += ts_exports(target, seen)
    return found


def python_exports(init):
    tree = ast.parse(read(init))
    names = []
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets):
            return sorted(ast.literal_eval(node.value))
        if isinstance(node, ast.ImportFrom):
            names += [a.asname or a.name for a in node.names]
        elif isinstance(node, (ast.FunctionDef, ast.ClassDef)) and not node.name.startswith("_"):
            names.append(node.name)
    return sorted(set(names))


def words(items):
    return ", ".join(items[:-1]) + ", and " + items[-1] if len(items) > 1 else "".join(items)


def rust_exports(lib):
    text = read(lib)
    modules, items, references = [], [], []
    for cfg, kind, name, imports in re.findall(
            r'^(?:#\[cfg\(([^\n]*)\)\]\n)?pub (mod|use) (\w+)(?:::([^;]+))?;', text, re.M):
        path = lib.with_name(name + ".rs")
        availability = "all targets"
        if cfg:
            availability = ("non-" if cfg.startswith("not") else "") + "`wasm32` only"
        if kind == "mod":
            if not cfg:
                availability += " (host-call functions may be target-gated)"
            modules.append([f"[`{name}`](../../{rel(path)})", availability])
        else:
            declarations = {n: k for k, n in re.findall(r"^pub (\w+) (\w+)", read(path), re.M)}
            for item in re.findall(r"\w+", imports):
                items.append([f"`{item}`", declarations[item], f"`{name}`", availability])
    for sig, name, path in re.findall(r'^(pub const fn (\w+)\(\)[^{]*)\{\s*"([^"]+)"', text, re.M):
        references.append([f"`{name}`", f"`{sig.strip()}`", f"[`{path}`](../../{path})"])
    macros = re.findall(r"^macro_rules!\s+(\w+)", read(lib.with_name("macros.rs")), re.M)
    return dict(modules=table(["Module", "Availability"], modules),
                items=table(["Item", "Kind", "Defined in", "Availability"], items),
                references=table(["Function", "Signature", "Returned repository path"], references),
                macros=words([f"`{m}!`" for m in macros]))


def wallet_exports(notes):
    root = ROOT / "sdk/wallet"
    package = json.loads(read(root / "package.json"))
    entries, helpers, factories = [], [], []
    for suffix, info in package["exports"].items():
        path = root / "src" / Path(info["import"]).with_suffix(".ts").name
        names = [name for _, name in TS_DECL.findall(read(path))]
        description = (notes.pop(path.name) if path.name in ("index.ts", "react.ts")
                       else ", ".join(f"`{n}`" for n in names))
        entries.append([f"`{package['name']}{suffix[1:]}`", f"[`src/{path.name}`](../../{rel(path)})", description])
    for name, description in notes.items():
        path = root / "src" / name
        declarations = {n for _, n in TS_DECL.findall(read(path))}
        check_keys(re.findall(r"`(\w+)`", description), declarations)
        helpers.append([f"[`{name}`](../../{rel(path)})", description])
    index = root / "src/modules/index.ts"
    for stem in re.findall(r"export \* from '\./([^']+).js'", read(index)):
        path = index.with_name(stem + ".ts")
        factory = re.sub(r"-(\w)", lambda m: m[1].upper(), stem)
        check_keys([factory], [n for _, n in TS_DECL.findall(read(path))])
        factories.append(f"[`{factory}`](../../{rel(path)})")
    return dict(wallet=package["name"], entry_count=len(entries), factories=words(factories),
                entries=table(["Import", "Source", "Surface"], entries),
                helpers=table(["Source", "Exports and behavior"], helpers))


def gen_sdk():
    ts = ROOT / "services/agent/sdk/typescript/src/index.ts"
    exports = sorted(set(ts_exports(ts, set())), key=lambda e: (e[2].removesuffix(".ts"), e[1], e[0]))
    py = ROOT / "services/agent/sdk/python/layerx_sdk/__init__.py"
    rs = ROOT / "programs/sdk/rust/src/lib.rs"
    parts = re.split(r"\n<!-- ([\w./-]+) -->\n", read(PAGES / "sdk.md"))
    notes = {key: value.strip() for key, value in zip(parts[1::2], parts[2::2])}
    fields = dict(typescript=table(["Export", "Kind", "Defined in"], [[f"`{n}`", k, f"`{src}`"] for k, n, src in exports]),
                  python="\n".join(f"- `{n}`" for n in python_exports(py)),
                  agent=json.loads(read(ts.parents[1] / "package.json"))["name"],
                  cosmos=json.loads(read(ROOT / "sdk/js/package.json"))["name"],
                  crate=re.search(r'^name = "([^"]+)"', read(rs.parents[1] / "Cargo.toml"), re.M)[1],
                  distribution=re.search(r'^name = "([^"]+)"', read(py.parents[1] / "pyproject.toml"), re.M)[1],
                  **rust_exports(rs), **wallet_exports(notes))
    return "sdk.md", re.sub(r"{{(\w+)}}", lambda m: str(fields[m[1]]).rstrip(), parts[0])


# CLI -----------------------------------------------------------------------

def kebab(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "-", name).lower()


def gen_cli():
    cli = ROOT / "tools/platform/cli/src"
    enums, flags = {}, {}
    variant_re = re.compile(r"((?:[ \t]*(?:///[^\n]*|#\[[^\n]*\])\n)*)[ \t]{4}([A-Z]\w*)\s*(\((?:Box<)?([\w:]+)>?\)|\{|,)")
    for src in sorted(cli.rglob("*.rs")):
        text = read(src)
        for attrs, field in re.findall(r"#\[arg\(([^]]*\blong\b[^]]*)\)\]\s+(?:pub\s+)?(\w+):", text):
            explicit = re.search(r'\blong\s*=\s*"([^"]+)"', attrs)
            flag = field.replace("_", "-")
            flags["flag." + flag] = "--" + (explicit[1] if explicit else flag)
        for m in re.finditer(r"#\[derive\([^)]*\bSubcommand\b[^)]*\)\]\s*(?:#\[[^\n]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?enum (\w+) \{\n(.*?)^\}",
                             text, re.S | re.M):
            body = m.group(2)
            body = re.sub(r"^[ \t]{8,}[^\n]*\n", "", body, flags=re.M)
            variants = []
            for attrs, name, _, inner, _ in [(v.group(1), v.group(2), v.group(3), v.group(4), None)
                                            for v in variant_re.finditer(body)]:
                doc = " ".join(l.strip()[3:].strip() for l in attrs.splitlines() if l.strip().startswith("///"))
                renamed = re.search(r'#\[command\([^\]]*name\s*=\s*"([^"]+)"', attrs)
                variants.append((renamed.group(1) if renamed else kebab(name), doc, (inner or "").split("::")[-1]))
            enums[m.group(1)] = (variants, rel(src))
    main = read(cli / "main.rs")
    bin_name = re.search(r'#\[command\(name = "([^"]+)"', main).group(1)
    parts = re.split(r"\n<!-- ([\w -]+) -->\n", read(PAGES / "cli.md"))
    notes = dict(zip(parts[1::2], parts[2::2]))
    # Group top-level commands by audience, retaining clap order within each.
    groups = {"wallet": ("wallet", "token"), "projects": ("new", "workspace", "environment", "key", "auth"),
              "registry": ("chains",), "accounts": ("account", "register", "faucet", "payment"),
              "programs": ("receipt", "program"), "legacy": ("emulator",), "agents": ("install", "mcp", "a2a")}
    group = {command: section for section, commands in groups.items() for command in commands}
    check_keys(group, [v[0] for v in enums["Command"][0]])
    blocks = {section: [] for section in groups}

    def walk(enum, prefix, depth):
        for name, doc, inner in enums[enum][0]:
            cmd = (prefix + " " + name).strip()
            section = group[cmd.split()[0]]
            level = depth - int(section in ("registry", "legacy"))
            if level >= 0:
                desc = notes.pop(cmd, doc).strip()
                line = "  " * level + f"- `{bin_name} {cmd}`"
                blocks[section].append(line + (f": {desc}" if desc else ""))
            if inner in enums:
                walk(inner, cmd, depth + 1)

    walk("Command", "", 0)
    check_keys(notes, ())
    workspace = [f"`{v[0]}`" for v in enums["WorkspaceCommand"][0]]
    config = read(cli / "config.rs")
    values = {key: "\n".join(lines) for key, lines in blocks.items()}
    values.update(binary=bin_name, workspace=", ".join(workspace[:-1]) + " and " + workspace[-1],
                  endpoint=re.search(r'endpoint: "([^"]+)"', config)[1],
                  network=re.search(r'network_id: (\d+)', config)[1])
    text = re.sub(r"{{(\w+)}}", lambda m: values[m[1]], parts[0])
    return "cli.md", re.sub(r"{{([\w.-]+)}}", lambda m: (flags if m[1].startswith("flag.") else values)[m[1]], text)


# Governance ----------------------------------------------------------------

def gen_governance():
    status = dict.fromkeys((
        "AddCWERC1155Pointer", "AddCWERC20Pointer", "AddCWERC721Pointer",
        "AddERCCW1155Pointer", "AddERCCW20Pointer", "AddERCCW721Pointer",
        "AddERCNativePointer",
    ), "Deprecated; always refused")
    status["LayerXCustody"] = "Retired at merge activation"
    active, historical, names = [], [], set()
    for base in ("modules", "sdk/x"):
        for src in sorted((ROOT / base).rglob("*.go")):
            if src.name.endswith("_test.go") or "testutil" in src.parts:
                continue
            for const, value in re.findall(r"\b(ProposalType\w*)(?:\s+string)?\s*=\s*\"(\w+)\"", read(src)):
                names.add(value)
                path = rel(src)
                row = [f"`{value}`", f"`{const}`", f"[{path}](../../{path})"]
                if value in status:
                    historical.append(row + [status[value]])
                else:
                    active.append(row)
    check_keys(status, names)
    headers = ["Type", "Constant", "Declaration source"]
    values = c_enum_values()
    gov = ROOT / "include/layerx/lxp_governance.h"
    acts = sorted(set(re.findall(r"\b(LXP?_GOV\w*)\s*=", read(gov))))
    address = re.search(r'GovAddress\s*=\s*"([^"]+)"', read(ROOT / "precompiles/gov/gov.go"))[1]
    return render("governance.md", address=address, active=table(headers, sorted(active)),
                  historical=table(headers + ["Execution status"], sorted(historical)),
                  kernel=table(["Constant", "Value"], [[f"`{a}`", f"`{values[a]}`"] for a in acts]))


TITLES = {
    "routes.md": "Hosted route catalogue",
    "rpc.md": "EVM JSON-RPC methods",
    "precompiles.md": "Precompile ABIs",
    "chain-modules.md": "Chain modules and parameters",
    "kernel-modules.md": "LayerX kernel modules",
    "sdk.md": "SDK surfaces",
    "cli.md": "CLI commands",
    "governance.md": "Governance proposal types",
}


def gen_index():
    links = "".join(f"- [{title}]({name})\n" for name, title in TITLES.items())
    return render("INDEX.md", links=links)


def main():
    if len(sys.argv) == 1:
        name, text = gen_precompiles()
        (ROOT / "docs/system" / name).write_text(text.rstrip("\n") + "\n", encoding="utf-8")
        return
    if len(sys.argv) != 2:
        raise SystemExit("usage: gen_system_docs.py [output-dir]")
    dest = Path(sys.argv[1])
    dest.mkdir(parents=True, exist_ok=True)
    docs = dict(g() for g in (gen_routes, gen_rpc, gen_precompiles, gen_chain_modules, gen_kernel_modules,
                              gen_sdk, gen_cli, gen_governance))
    name, text = gen_index()
    docs[name] = text
    for name, text in docs.items():
        (dest / name).write_text(text.rstrip("\n") + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
