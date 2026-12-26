"""Audit the release documentation against the registered node plans and stores."""

import json
from pathlib import Path
import re

import pytest


ROOT = Path(__file__).resolve().parents[3]
NODE_DOCS = (
    (
        "services/platform/hosted/gateway/README.md",
        "The px namespace is served at the node root from node state;",
        "px_openSession, px_register and px_requestFunds are hosted operations.",
    ),
    (
        "docs/readme/PUBLIC-RPC.md",
        "The node serves the px namespace at the root path, answering from node state.",
        "px_register and px_requestFunds validate their parameters and answer -32004 "
        "with error data code hosted_gateway_service_required: registration and funding "
        "are operations of the operator-deployed",
    ),
    (
        "docs/readme/NETWORK.md",
        "The node answers the px namespace from node state.",
        "px_register and px_requestFunds are operations of the hosted identity and faucet services:",
    ),
    (
        "docs/paxeer-network.md",
        "The px namespace is served at the node root from node state;",
        "px_register and px_requestFunds use the hosted services.",
    ),
    (
        "docs/runbooks/paxeer-x-fork.md",
        "The px namespace is served at the node root from node state;",
        "only px_register and px_requestFunds are hosted operations.",
    ),
)
RUNBOOK = "spec/layerx-merge/docs/activation-runbook.md"


def read(relative):
    return (ROOT / relative).read_text(encoding="utf-8")


def prose(relative):
    return " ".join(read(relative).replace("`", "").split())


def go_function(source, name):
    match = re.search(
        rf"^func (?:\([^\n]*\) )?{re.escape(name)}\([^\n]*\{{(.*?)^\}}",
        source,
        re.MULTILINE | re.DOTALL,
    )
    assert match is not None, f"missing Go function: {name}"
    return match.group(1)


SHARED_CONSTANTS = {
    "pcommon": "precompiles/common/precompiles.go",
    "precompiles": "precompiles/setup.go",
    "launchpadprecompile": "precompiles/launchpad/order_payment.go",
    "namesprecompile": "precompiles/names/layout.go",
}


def plan_value(name):
    declarations = "\n".join(
        read(f"node/{file}")
        for file in (
            "upgrades.go",
            "upgrades_v6120.go",
            "upgrades_perps_pull.go",
            "upgrades_goal2.go",
        )
    )
    expressions = re.findall(
        rf"^const {re.escape(name)} = (\S+)", declarations, re.MULTILINE
    )
    assert len(expressions) == 1, f"expected one declaration for {name}"
    expression = expressions[0]
    package, separator, shared = expression.partition(".")
    if separator and package in SHARED_CONSTANTS:
        source = read(SHARED_CONSTANTS[package])
        if package == "namesprecompile":
            blocks = re.findall(r"^const \(\n(.*?)^\)", source, re.MULTILINE | re.DOTALL)
            expressions = re.findall(
                rf"^[ \t]+{re.escape(shared)}[ \t]*=[ \t]*(.*)$",
                "\n".join(blocks),
                re.MULTILINE,
            )
        else:
            expressions = re.findall(
                rf'^const {re.escape(shared)} = ("[^"\n]+")',
                source,
                re.MULTILINE,
            )
        assert len(expressions) == 1, f"missing shared plan constant: {shared}"
        expression = expressions[0]
    assert re.fullmatch(r'"[^"\n]+"', expression), expression
    return expression[1:-1]


def plan_rows():
    section = read(RUNBOOK).split("## Plans\n", 1)[1].split("\n## ", 1)[0]
    rows = [
        [cell.strip() for cell in line.strip("|").split("|")]
        for line in section.splitlines()
        if line.startswith("| ")
    ]
    assert rows[0] == [
        "Plan",
        "Handler",
        "Stores added",
        "Stores deleted",
        "Precompile gate",
        "Pending rule",
    ]
    assert all(len(row) == 6 for row in rows)
    return rows[2:]


@pytest.mark.parametrize("relative,node_fact,hosted_fact", NODE_DOCS)
def test_public_node_docs_serve_px_at_root_with_only_two_hosted_operations(
    relative, node_fact, hosted_fact,
):
    text = prose(relative)
    retired_claims = (
        "The gateway's px_* methods are a hosted contract",
        "public node does not deploy those APIs",
        "Do not assume a public node implements px_*",
        "they are not public node methods",
        "The hosted gateway's px_ methods",
        "Hosted px_ methods are specified separately",
    )
    for claim in retired_claims:
        assert claim.lower() not in text.lower(), (relative, claim)
    assert node_fact in text, relative
    assert hosted_fact in text, relative


def registered_plans(source):
    names = re.findall(
        r"SetUpgradeHandler\((\w+),", go_function(source, "RegisterUpgradeHandlers")
    )
    # upgradeName is the separate loop over historical embedded tags.
    return [name for name in names if name != "upgradeName"]


def test_release_page_names_the_released_version_and_its_registered_plan():
    text = prose("RELEASE.md")
    assert "PAXD_RELEASE_LAYERXD" not in text
    assert "enable the retired daemon option" not in text
    release = json.loads(read("tools/release/version.json"))
    version, upgrade = release["version"], release["upgrade"]
    assert (
        f"Release **{version}** carries the governed minor plan **{upgrade}**." in text
    )
    symbols = [
        name
        for name in registered_plans(read("node/upgrades.go"))
        if plan_value(name) == upgrade
    ]
    assert len(symbols) == 1, (upgrade, symbols)
    assert f"declares and registers {symbols[0]}." in text
    assert f"## Operating {version}" in text
    number = version.removeprefix("v")
    for page in ("release-notes", "operator-runbook"):
        relative = f"docs/release/{number}-{page}.md"
        assert f"]({relative})" in text
        assert (ROOT / relative).is_file()


def test_consensus_ledger_opens_700_with_merge_and_later_anchor_deletion():
    text = prose("docs/release/consensus-commits.md")
    assert "The next release is **v7.0.0**" in text
    assert "The next release is **v6.12.0**" not in text
    ledger = prose("docs/release/consensus-commits.md").split(
        "## v7.0.0 ledger", 1
    )[1].split("## Historical", 1)[0]
    for fact in (
        plan_value("MergeUpgrade"),
        "MergeUpgrade",
        "mergeUpgradePlan",
        plan_value("AnchorStoreDeleteUpgrade"),
        "AnchorStoreDeleteUpgrade",
        "then runs module migrations.",
        "layerxanchor",
        "Apply the merge first; retain the anchor store until the separately coordinated deletion height.",
    ):
        assert fact in ledger, fact
    assert re.search(r"\| [0-9a-f]{40} \|", ledger)


def test_interop_documents_archive_attestation_bindings_and_sequencer_receipts():
    text = prose("services/interop/README.md")
    assert "mirror archive" in text
    assert "Attestation bindings and network receipts" in text
    for fact in (
        "GET /v1/deposit/{chainId}/{txHash}/{logIndex}",
        "GET /v1/release/{chainId}/{paxeerTxHash}/{nonce}",
        "distinct-attestor threshold",
        "pax_sequencerReceipt",
        "submitted",
        "receipted",
        "committed",
        "ProtocolReceipt v2",
        "inclusive height windows",
        "layerx-receipt-proof-v2",
        "does not prove BFT commit",
        "no vault or custody",
    ):
        assert fact in text, fact
    assert "402LXP" not in text
    assert "Custody and withdrawal guarantees stay on the Paxeer X chain" not in text
    assert (ROOT / "docs/interop/PORTABILITY.md").is_file()
    assert (ROOT / "spec/layerx-merge/contracts/interop.md").is_file()


def test_activation_runbook_lists_every_explicitly_registered_plan_in_node_order():
    source = read("node/upgrades.go")
    known = re.search(
        r"return \[\]string\{([^}]+)\}", go_function(source, "knownUpgradePlans")
    )
    assert known is not None
    symbols = [name.strip() for name in known.group(1).split(",") if name.strip()]
    explicit = registered_plans(source)
    assert symbols and [name for name in explicit if name in symbols] == symbols
    rows = plan_rows()
    assert [row[0] for row in rows] == [plan_value(name) for name in symbols]
    for symbol, row in zip(symbols, rows, strict=True):
        handler = re.search(
            rf"SetUpgradeHandler\({re.escape(symbol)}, app\.(\w+)\)", source
        )
        assert handler is not None, symbol
        if symbol == "AnchorStoreDeleteUpgrade":
            body = go_function(source, handler.group(1))
            assert "mergeHeight <= 0 || mergeHeight >= ctx.BlockHeight()" in body
            assert "app.mm.RunMigrations(ctx, app.configurator, fromVM)" in body
        assert row[1] == handler.group(1)
        pending = "done_height == 0"
        if symbol == "ActivationUpgrade":
            pending += " and not activation_modules_present"
        assert row[5] == pending
    # The other registered plans apply only when the chain schedules them.
    section = read(RUNBOOK).split(
        "## Plans applied by the chain's schedule only\n", 1
    )[1].split("\n## ", 1)[0]
    documented = dict(
        re.findall(r"^\| (v[\d.]+) \| (\w+) \| [^|]+ \|$", section, re.MULTILINE)
    )
    scheduled = {}
    for symbol in explicit:
        if symbol in symbols:
            continue
        handler = re.search(
            rf"SetUpgradeHandler\({re.escape(symbol)}, (?:app\.(\w+)\)|func\()", source
        )
        assert handler is not None, symbol
        scheduled[plan_value(symbol)] = handler.group(1) or "inline"
    assert documented == scheduled


def test_activation_runbook_stage_2_row_matches_the_node():
    row = {row[0]: row for row in plan_rows()}[plan_value("GOAL2_PLAN_NAME")]
    # The store loader has no case for this plan, so it changes no store.
    stores = go_function(read("node/app.go"), "layerxStoreUpgrades")
    assert "GOAL2_PLAN_NAME" not in stores
    assert row[2:4] == ["none", "none"]
    gate = go_function(read("node/precompiles_goal2.go"), row[4])
    assert re.search(r"Upgrade:\s+GOAL2_PLAN_NAME,", gate)
    ledger = prose("docs/release/consensus-commits.md")
    assert "It is unreleased and unscheduled;" in ledger
    assert f"{row[0]} is unreleased and has no height" in prose(RUNBOOK)


def test_activation_runbook_merge_stores_match_on_disk_keys_and_delete_plan():
    source = read("node/upgrades.go")
    constants = dict(
        re.findall(
            r'^\s*(\w+StoreKey)\s*=\s*"([^"\n]+)"',
            read("storage/common/keys/store_keys.go"),
            re.MULTILINE,
        )
    )
    names = re.findall(
        r"storekeys\.(\w+StoreKey)", go_function(source, "mergeStoreUpgrades")
    )
    assert names and len(names) == len(set(names))
    expected_stores = [constants[name] for name in names]
    rows = {row[0]: row for row in plan_rows()}
    merge = rows[plan_value("MergeUpgrade")]
    assert merge[2].split(", ") == expected_stores
    assert merge[3] == "none"
    assert merge[4] == "mergePrecompileGate"
    table = read(RUNBOOK).split("## Merge stores\n", 1)[1].split("\n## ", 1)[0]
    documented_stores = re.findall(
        r"^\| `storekeys\.(\w+)` \| `([^`]+)` \|$", table, re.MULTILINE
    )
    assert documented_stores == list(zip(names, expected_stores, strict=True))
    assert "layerxhost" not in prose(RUNBOOK)
    app = read("node/app.go")
    deleted = re.search(r'^const retiredAnchorStoreName = "([^"\n]+)"', app, re.M)
    assert deleted is not None
    assert re.search(
        r"case AnchorStoreDeleteUpgrade:\s*return storetypes\.StoreUpgrades"
        r"\{Deleted: \[\]string\{retiredAnchorStoreName\}\}",
        go_function(app, "layerxStoreUpgrades"),
    )
    deletion = rows[plan_value("AnchorStoreDeleteUpgrade")]
    assert deletion[2] == "none"
    assert deletion[3] == deleted.group(1)
    assert deletion[4] == "none"
