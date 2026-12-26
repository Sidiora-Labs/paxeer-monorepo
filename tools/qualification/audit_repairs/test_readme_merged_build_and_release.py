"""Offline source proof for audit 22.30.183/f051 after README task 22.31.470.

This qualifies documentation; it does not execute the native node or contact RPC.
"""

import ast
import json
from pathlib import Path
import re
import shlex
import tomllib
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[3]
NETWORK_PATH = ROOT / "docs/readme/NETWORK.md"
README = NETWORK_PATH.read_text(encoding="utf-8")
RECORD = (ROOT / "spec/layerx-merge/programme/records/tools/qualification/audit_repairs/repair_22_33_888.kvx")


def source(path):
    return (ROOT / path).read_text(encoding="utf-8")


def section(heading, level=3):
    marker = "#" * level + " " + heading + "\n"
    assert README.count(marker) == 1, heading
    lines = []
    fence = None
    for line in README.split(marker, 1)[1].splitlines(keepends=True):
        delimiter = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if delimiter:
            ticks, suffix = delimiter.groups()
            if fence is None:
                fence = ticks
            elif ticks[0] == fence[0] and len(ticks) >= len(fence) and not suffix.strip():
                fence = None
        elif fence is None and re.match(r"^#{1," + str(level) + r"} ", line):
            break
        lines.append(line)
    return "".join(lines)


def make_rule(text, target):
    """Read concrete prerequisites and tabbed recipes, without invoking make."""
    matches = list(re.finditer(r"^" + re.escape(target) + r":([^\n]*)\n", text, re.M))
    assert matches, target
    prerequisites = set()
    recipes = []
    for match in matches:
        prerequisites.update(match.group(1).split())
        for line in text[match.end():].splitlines():
            if not line.startswith("\t"):
                break
            recipes.append(line.lstrip("\t"))
    return prerequisites, "\n".join(recipes)


def test_f051_one_bft_network_embeds_kernel_in_paxd():
    overview = section("What is Paxeer X Network?", 2)
    for fact in (
        "The LayerX kernel runs inside every `paxd` node.", "chain ID **125** (`0x7d`)",
        "It executes each transaction when it arrives, assigns the next position "
        "in one global sequence, returns a signed execution receipt and builds "
        "each block.",
        "Validators check that block and commit it.", "A receipt is final when the validators commit its block.",
        "A receipt is final when the validators commit its block.",
        "A receipt is final once its block is committed",
        "no separate kernel daemon, sequencer service or checkpoint deployment",
        "External checkpoint settlement is retired",
        "Sub-chains are tenant domains stored in the database",
        "does not require new node infrastructure",
    ):
        assert fact in overview, fact
    assert "app.LayerXHost, err = NewHost(" in source("node/app.go")
    assert 'import "C"' in source("modules/lxphost/host.go")
    assert "var _ tmtypes.SequencerSource = (*ConsensusSource)(nil)" in source(
        "node/sequencer/consensus_source.go"
    )
    topology = re.findall(r"```mermaid\n(.*?)\n```", overview, re.S)
    assert len(topology) == 1
    for fact in (
        "subgraph Network[Paxeer X / EVM chain 125]",
        "subgraph Node[paxd]", "RPC --> Order --> Host --> Native",
        "Validators -->|Commit| State[Committed block and chain state]",
    ):
        assert fact in topology[0], fact


def test_f051_chain_125_probe_uses_numbered_root_json_rpc_hosts():
    quickstart = section("Quick start: connect to chain 125")
    for fact in (
        "Set `PAXEER_RPC_URL` to a node root URL",
        "Send HTTPS JSON-RPC requests to the root path without a route suffix",
        "Confirm the chain ID before signing or broadcasting",
        "compare `eth_blockNumber`",
        "gateway contract does not establish method availability at public node URLs",
    ):
        assert fact in quickstart, fact
    links = dict(re.findall(r"\[([^]]+)\]\(([^)]+)\)", quickstart))
    reference_path = NETWORK_PATH.parent / links["public RPC reference"]
    assert reference_path.resolve() == (
        ROOT / "docs/site/paxeer-docs/src/app/public-rpc/page.tsx"
    ).resolve()
    reference = reference_path.read_text(encoding="utf-8")
    assert "HTTP JSON-RPC requests use the endpoint root" in reference
    assert "125 / <code>0x7d</code>" in reference
    public_rpc = (ROOT / "docs/readme/PUBLIC-RPC.md").read_text(encoding="utf-8")
    for fact in (
        "Paxeer X Network serves JSON-RPC at the root path of its public node names",
        "Use `api1` through `api14.mainnet-beta.paxeer.network` or",
        "`api-mainnet-beta.paxeer.network`, all at the root path",
        "`node.hyperpaxeer.com` is only the hpx library mirror, never a JSON-RPC endpoint",
    ):
        assert fact in public_rpc, fact
    hosts = {
        "api-mainnet-beta.paxeer.network",
        *(f"api{i}.mainnet-beta.paxeer.network" for i in range(1, 15) if i != 7),
    }
    urls = [
        urlsplit(url)
        for url in re.findall(r"https?://[^\s`<>)]+", public_rpc)
    ]
    assert {url.hostname for url in urls} == hosts
    for url in urls:
        assert url.scheme == "https" and url.hostname in hosts
        assert url.path in ("", "/")
        assert not (url.query or url.fragment or url.username or url.password)
        assert url.port is None
    blocks = re.findall(r"```sh\n(.*?)\n```", quickstart, re.S)
    assert len(blocks) == 1
    argv = shlex.split(blocks[0].replace("\\\n", " "), comments=True)
    assert argv[0] == "curl"
    assert argv[argv.index("--max-time") + 1] == "10"
    assert argv[argv.index("-H") + 1] == "Content-Type: application/json"
    assert argv[argv.index("-sS") + 1] == "$PAXEER_RPC_URL"
    assert json.loads(argv[argv.index("-d") + 1]) == {
        "jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []
    }
    assert '# Expected result: "0x7d"' in blocks[0]
    assert 'if path == "" {\n\t\treturn r.URL.Path == "/"' in source("rpc/rpcstack.go")


def test_f051_transaction_to_committed_receipt_source_path():
    flow = section("Submit a transaction and follow its committed receipt")
    for fact in (
        "secp256k1 EIP-1559 transaction for chain ID `125`",
        "`eth_getTransactionCount`", "`eth_sendRawTransaction`", "transaction hash",
        "durable WAL acknowledgement", "Receipt order is proposal order",
        "`submitted` has no execution receipt yet",
        "`receipted` includes signed execution evidence",
        "`committed` additionally names the block", "`MsgSequenceBatch`",
        "Wait for `committed` and authenticate the block commitment",
        "`eth_getTransactionReceipt`", "commitment does not mean execution succeeded",
        "`eth_call` at an explicit committed height",
        "No separate service endpoint is required",
    ):
        assert fact in flow, fact
    send = source("rpc/send.go")
    assert "return hash, s.acceptOnSequencer(ctx, tx)" in send
    assert "return s.forwardToSequencer(ctx, hash, input)" in send
    assert "s.sendConfig.Sequencer.Accept(txbz)" in send
    accepter = source("node/sequencer/accepter.go")
    assert accepter.index("a.rep.Release(context.Background(), &wal.Accept{") < accepter.index(
        "a.src.Record(common.Hash(acc.ActivityID), send)"
    )
    receipt = source("rpc/sequencer_receipt.go")
    assert 'const SequencerReceiptMethod = "pax_sequencerReceipt"' in receipt
    assert re.findall(r'Rung\w+ Rung = "(\w+)"', receipt) == [
        "submitted", "receipted", "committed"
    ]
    assert "a.coveringHeight(decoded.GlobalSequence, decoded.ResultingStateRoot, uint64(view.Height))" in receipt
    assert "result.Rung, result.BlockNumber, result.BlockHash = RungCommitted" in receipt
    proof = section("Receipt and proof verification")
    for fact in (
        "ProtocolReceipt v2", "pinned for the receipt height",
        "`committed` rung requires coverage by the committed block's `MsgSequenceBatch`",
        "authenticate the block header and CometBFT commit",
        "trusted validator information", "authenticated root at the relevant height and key",
    ):
        assert fact in proof, fact
    assert "codec.DecodeReceipt(receiptBytes)" in source("layerxproof/verify/receipt.go")


def test_f051_custody_and_checkpoint_executors_are_explicitly_retired():
    native = section("EVM and Native Precompiles")
    for fact in (
        "`layerxVerify` (`0x1012`) and `layerxCustody` (`0x1013`)",
        "interfaces are retired at the merge",
        "`layerxAnchor` (`0x1014`) rejects writes after the merge",
        "historical views retire at `v7.0-anchor-store-delete`",
        "not active funding or checkpoint executors", "`LXP_MODULE_DISABLED`",
        "Historical anchor reads before store deletion are archive-only",
        "External checkpoint registration, guarantor attestations and the L0–L4 settlement ladder are retired",
        "archived formats add no settlement step to current block finality",
    ):
        assert fact in native, fact
    assert "custody deposit and credit-attestation funding flow is retired" in section(
        "Accounts and native funding"
    )
    assert 'pcommon.RetiredRevert("layerxVerify")' in source(
        "precompiles/layerxverify/layerxverify.go"
    )
    assert "if p.keeper.Retired(ctx)" in source("precompiles/layerxcustody/layerxcustody.go")
    anchor = source("precompiles/layerxanchor/layerxanchor.go")
    assert "!isView(method.Name) && pcommon.RetiredAt(ctx, p.upgrades(), pcommon.MergeUpgrade" in anchor
    assert "pcommon.RetiredAt(ctx, p.upgrades(), StoreDeleteUpgrade" in anchor
    for stale in (
        r"\blayerxd\b", r"\blx_[A-Za-z0-9_*]*", r"https?://[^\s`<>)]+/rpc(?:/|\b)",
        r"kernel still runs separately", r"merge (?:is|remains) (?:only )?(?:a )?draft",
        r"checkpoints settle through",
    ):
        assert not re.search(stale, README, re.I), stale


def test_f051_retained_build_targets_match_real_makefile_recipes():
    build = section("Build")
    for fact in (
        "make paxd-build", "make paxeer-build", "make -f chain.mk build",
        "build/liblayerx.a", "programs/target/release/liblayerx_programs_sandbox.a",
        "tools/release/version.json", "./build/paxd version",
        './build/paxd start --home "$PAXD_HOME"',
        "For kernel library and development tools without rebuilding the node",
        "This builds the kernel archive, genesis builder and module registry",
        "running network entry point is `paxd`",
    ):
        assert fact in build, fact
    commands = re.findall(r"```sh\n(.*?)\n```", build, re.S)
    assert any(shlex.split(block, comments=True) == ["make", "build"] for block in commands)
    makefile = source("Makefile")
    assert make_rule(makefile, "build")[0] == {
        "$(LIBRARY)", "layerx-genesis-build", "layerx-module-registry"
    }
    assert re.search(r"^LIBRARY := \$\(BUILD_DIR\)/liblayerx\.a$", makefile, re.M)
    assert make_rule(makefile, "paxd-native-libs")[0] == {"$(LIBRARY)", "programs-release-build", "evmone-lib"}
    prerequisites, recipe = make_rule(makefile, "paxd-build")
    assert prerequisites == {"paxd-native-libs"}
    assert "jq -er .version tools/release/version.json" in recipe
    assert '$(PAXEER_MAKE) build VERSION="$$version"' in recipe
    assert 'VERSION="$$version"' in recipe
    assert "sdk/version.Version=$(VERSION)" in source("chain.mk")
    assert "BUILD_FLAGS = -tags \"$(build_tags)\" -ldflags '$(paxd_ldflags)'" in source("chain.mk")
    assert "$(PAXEER_MAKE) build" in make_rule(makefile, "paxeer-build")[1]
    chain = source("chain.mk")
    prerequisites, recipe = make_rule(chain, "build")
    assert prerequisites == {"paxd-native-libs"}
    assert "go build $(BUILD_FLAGS) -o ./build/paxd ./daemon/paxd" in recipe
    assert "-f Makefile paxd-native-libs" in make_rule(chain, "paxd-native-libs")[1]
    archives = re.search(r"^NATIVE_ARCHIVES := (.+)$", chain, re.M)
    assert archives is not None
    assert archives.group(1).split() == [
        "$(PAXEER_PROJECT_HOME)/build/liblayerx.a",
        "$(PAXEER_PROJECT_HOME)/programs/target/release/liblayerx_programs_sandbox.a",
    ]


def test_f051_release_status_describes_merged_runtime_and_upgrade_gates():
    release = section("Releases and Network Upgrades")
    for fact in (
        "merged runtime executes kernel activity inside `paxd`",
        "validators commit it in the same block", "`v7.0` merge handler",
        "retires the old custody/checkpoint write paths",
        "`v7.0-anchor-store-delete` removes the historical anchor store",
        "network's recorded upgrade height",
    ):
        assert fact in release, fact
    upgrades = source("node/upgrades.go")
    assert "SetUpgradeHandler(MergeUpgrade, app.mergeUpgradePlan)" in upgrades
    assert 'const AnchorStoreDeleteUpgrade = "v7.0-anchor-store-delete"' in upgrades
    assert "SetUpgradeHandler(AnchorStoreDeleteUpgrade," in upgrades
    assert "This reference page describes the integrated network architecture" in section("Specification", 2)


def test_f051_record_maps_all_proofs_and_preserves_scope_and_evidence_limits():
    record = tomllib.loads(RECORD.read_text(encoding="utf-8"))
    task = record["task"]["22"]["33"]["888"]
    finding = record["finding"]["f051"]
    assert finding["audit"] == "22.30.183" and finding["file"] == "README.md"
    audit = source("spec/layerx-merge/programme/audit/records/22.30.183.kvx")
    block = re.search(r"^\[finding\.f051\]\n.*?(?=^\[|\Z)", audit, re.M | re.S)
    assert block is not None
    original = tomllib.loads(block.group(0))["finding"]["f051"]
    assert original["class"] == finding["class"] == "doc-drift"
    assert original["severity"] == finding["severity"] == "medium"
    assert original["expected"] == finding["expected"]
    declared = {
        node.name for node in ast.parse(Path(__file__).read_text(encoding="utf-8")).body
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")
    }
    assert set(finding["tests"]) == declared
    assert task["base_revision"] == "399c122802fbe3326c62ef9251760c3e53ee4060"
    assert task["verify_cmd"] == (
        "python3 -m pytest -q tools/qualification/audit_repairs/test_readme_merged_build_and_release.py"
    )
    assert task["build_cmd"] == "python3 --version"
    assert task["evidence_ledger"] == "/out/run/gates.jsonl"
    assert "same candidate revision" in task["evidence"]
    assert "source facts" in task["source_proof"]
    assert "not executed" in task["review_only"]
    assert "No pre-change verification was run" in task["baseline"]
    assert task["wiring_requests"] == []
    assert record["wiring"]["readme"]["path"] == "README.md"
    assert record["wiring"]["readme"]["owner_domain"] == 17
    assert record["wiring"]["readme"]["owner_task"] == "22.31.470"
    assert record["wiring"]["readme"]["missing_facts"] == []
