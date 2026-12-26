"""Finding 23: qualify the owning task's README through offline source facts.

These checks do not execute a node, perform consensus or contact public RPC.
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
PUBLIC_RPC = (ROOT / "docs/readme/PUBLIC-RPC.md").read_text(encoding="utf-8")
RECORD = ROOT / "spec/layerx-merge/programme/records/tools/qualification/audit_repairs/repair_22_33_1033.kvx"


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


def test_merged_network_merged_paxd_network_and_block_finality():
    overview = section("What is Paxeer X Network?", 2)
    assert "There is no separate LayerX interface, router, or unified `/rpc` endpoint." in source(
        "docs/wiki/Protocol.md"
    )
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
    ):
        assert fact in overview, fact
    assert "app.LayerXHost, err = NewHost(" in source("node/app.go")
    assert 'import "C"' in source("modules/lxphost/host.go")
    assert "var _ tmtypes.SequencerSource = (*ConsensusSource)(nil)" in source(
        "node/sequencer/consensus_source.go"
    )
    for obsolete in (
        r"\blayerxd\b", r"two (?:execution )?domains",
        r"kernel (?:still )?runs separately", r"merge is (?:only )?a draft",
        r"\bLNI\b", r"cmd/layerxd",
    ):
        assert not re.search(obsolete, README, re.I), obsolete


def test_merged_network_public_rpc_hosts_and_chain_probe():
    quickstart = section("Quick start: connect to chain 125")
    assert "Use `api1` through `api14.mainnet-beta.paxeer.network` or" in PUBLIC_RPC
    assert "`api-mainnet-beta.paxeer.network`, all at the root path." in PUBLIC_RPC
    assert "Send HTTPS JSON-RPC requests to the root path without a route suffix" in quickstart
    assert "Set `PAXEER_RPC_URL` to a node root URL" in quickstart
    hosts = {"api-mainnet-beta.paxeer.network"} | {
        f"api{i}.mainnet-beta.paxeer.network" for i in range(1, 15) if i != 7
    }
    urls = re.findall(r"https?://[^\s`<>)]+", PUBLIC_RPC)
    public_urls = [urlsplit(url) for url in urls if urlsplit(url).hostname in hosts]
    assert {url.hostname for url in public_urls} == hosts
    for url in re.findall(r"https?://[^\s`<>)]+", PUBLIC_RPC):
        parsed = urlsplit(url)
        if parsed.hostname and parsed.hostname.endswith("mainnet-beta.paxeer.network"):
            assert parsed.hostname in hosts
            assert parsed.scheme == "https" and parsed.path in ("", "/")
            assert not parsed.query and not parsed.fragment
    blocks = re.findall(r"```sh\n(.*?)\n```", quickstart, re.S)
    assert len(blocks) == 1
    argv = shlex.split(blocks[0].split("\n# Expected result:")[0].replace("\\\n", " "))
    assert argv[0] == "curl"
    assert argv[argv.index("--max-time") + 1] == "10"
    assert argv[argv.index("-H") + 1] == "Content-Type: application/json"
    assert [arg for arg in argv if arg.startswith(("https://", "http://", "$"))] == [
        "$PAXEER_RPC_URL"
    ]
    assert json.loads(argv[argv.index("-d") + 1]) == {
        "jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []
    }
    assert '# Expected result: "0x7d"' in blocks[0]
    assert "node.hyperpaxeer.com` is only the hpx library mirror" in PUBLIC_RPC
    assert "never a JSON-RPC endpoint" in PUBLIC_RPC
    assert "gateway contract does not establish method availability at public node URLs" in quickstart
    assert 'if path == "" {\n\t\treturn r.URL.Path == "/"' in source("rpc/rpcstack.go")


def test_merged_network_transaction_transport_and_committed_receipt_consumer():
    flow = section("Submit a transaction and follow its committed receipt")
    steps = re.findall(r"^\d+\. (.*)$", flow, re.M)
    assert len(steps) == 4
    for step, facts in zip(steps, (
        ("eth_chainId", "eth_getTransactionCount", "chain ID `125`", "Sign"),
        ("eth_sendRawTransaction", "root JSON-RPC URL", "transaction hash", "durable WAL acknowledgement"),
        ("pax_sequencerReceipt", "`submitted`", "`receipted`", "`committed`", "MsgSequenceBatch"),
        ("authenticate the block commitment", "eth_getTransactionReceipt", "status and logs", "eth_call", "committed height"),
    )):
        for fact in facts:
            assert fact in step, fact
    assert "commitment does not mean execution succeeded" in steps[3]
    send = source("rpc/send.go")
    assert "return hash, s.acceptOnSequencer(ctx, tx)" in send
    assert "return s.forwardToSequencer(ctx, hash, input)" in send
    assert "s.sendConfig.Sequencer.Accept(txbz)" in send
    release = source("node/sequencer/accepter.go")
    assert release.index("a.rep.Release(context.Background(), &wal.Accept{") < release.index(
        "a.src.Record(common.Hash(acc.ActivityID), send)"
    )
    receipts = source("rpc/sequencer_receipt.go")
    assert re.findall(r'Rung\w+ Rung = "(\w+)"', receipts) == [
        "submitted", "receipted", "committed"
    ]
    assert 'const SequencerReceiptMethod = "pax_sequencerReceipt"' in receipts
    assert "a.coveringHeight(decoded.GlobalSequence, decoded.ResultingStateRoot, uint64(view.Height))" in receipts
    assert "result.Rung, result.BlockNumber, result.BlockHash = RungCommitted" in receipts
    proof = section("Receipt and proof verification")
    for fact in (
        "pinned for the receipt height", "`committed` rung requires coverage",
        "authenticate the block header and CometBFT commit", "trusted validator information",
        "Neither a transaction hash nor a signed execution receipt alone establishes block commitment",
    ):
        assert fact in proof, fact


def test_merged_network_retired_custody_and_checkpoint_executors():
    native = section("EVM and Native Precompiles")
    for fact in (
        "`layerxVerify` (`0x1012`) and `layerxCustody` (`0x1013`) interfaces are retired",
        "`layerxAnchor` (`0x1014`) rejects writes after the merge",
        "historical views retire at `v7.0-anchor-store-delete`",
        "retired refusal surfaces", "not active funding or checkpoint executors",
        "Historical anchor reads before store deletion are archive-only",
        "guarantor attestations and the L0–L4 settlement ladder are retired",
        "archived formats add no settlement step to current block finality",
    ):
        assert fact in native, fact
    assert "custody deposit and credit-attestation funding flow is retired" in section(
        "Accounts and native funding"
    )
    assert 'pcommon.RetiredRevert("layerxVerify")' in source("precompiles/layerxverify/layerxverify.go")
    assert "if p.keeper.Retired(ctx)" in source("precompiles/layerxcustody/layerxcustody.go")
    anchor = source("precompiles/layerxanchor/layerxanchor.go")
    assert "!isView(method.Name) && pcommon.RetiredAt(ctx, p.upgrades(), pcommon.MergeUpgrade" in anchor
    assert "pcommon.RetiredAt(ctx, p.upgrades(), StoreDeleteUpgrade" in anchor


def test_merged_network_node_bringup_is_distinct_from_kernel_library_development():
    build = section("Build")
    blocks = re.findall(r"```sh\n(.*?)\n```", build, re.S)
    commands = [
        [shlex.split(line, comments=True) for line in block.splitlines() if line.strip()]
        for block in blocks
    ]
    assert commands[0] == [["make", "paxd-build"]]
    assert commands[1] == [
        ["./build/paxd", "version"], ["./build/paxd", "start", "--home", "$PAXD_HOME"]
    ]
    assert commands[2] == [["make", "build"]]
    for fact in (
        "operator-provisioned, initialized node home", "operator-provided genesis and consensus chain identifier",
        "Building the binary alone does not provision network membership",
        "For kernel library and development tools without rebuilding the node",
        "The running network entry point is `paxd`",
        "build/liblayerx.a", "programs/target/release/liblayerx_programs_sandbox.a",
    ):
        assert fact in build, fact
    makefile = source("Makefile")
    assert "\npaxd-native-libs: $(LIBRARY) programs-release-build evmone-lib\n" in makefile
    assert "\npaxd-build: paxd-native-libs\n" in makefile
    assert "-o ./build/paxd ./daemon/paxd" in source("chain.mk")
    docs = section("Documentation", 2)
    for target in (
        "docs/site/paxeer-docs/src/app/public-rpc/page.tsx", "docs/wiki/Getting-Started-Beta.md",
        "docs/site/paxeer-docs/src/app/checkpoints/page.tsx", "#build",
    ):
        link = target if target.startswith("#") else f"../../{target}"
        assert f"]({link})" in docs, target
    for target in re.findall(r"\]\(([^)]+)\)", docs + build):
        if not target.startswith(("https:", "http:", "#")):
            assert (NETWORK_PATH.parent / target.split("#", 1)[0]).exists(), target
    release = section("Releases and Network Upgrades")
    assert "executes kernel activity inside `paxd`" in release
    assert "validators commit it in the same block" in release


def test_merged_network_record_maps_finding_to_proofs_and_private_evidence():
    record = tomllib.loads(RECORD.read_text(encoding="utf-8"))
    task = record["task"]["22"]["33"]["1033"]
    finding = record["finding"]["23"]
    audit = tomllib.loads(source("spec/layerx-merge/programme/audit/records/22.30.39.kvx"))
    assert finding["audit"] == "22.30.39"
    for field in ("file", "class", "severity", "owner_domain"):
        assert finding[field] == audit["finding"]["23"][field]
    declared = {
        node.name for node in ast.parse(Path(__file__).read_text(encoding="utf-8")).body
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")
    }
    assert set(finding["tests"]) == declared
    assert task["readme_owner_task"] == "22.31.470"
    assert task["wiring_requests"] == []
    assert "No pre-change verification was run" in task["baseline"]
    assert "source facts" in task["source_proof"]
    assert "not executed" in task["review_only"]
    assert task["verify_cmd"] == "python3 -m pytest -q tools/qualification/audit_repairs/test_readme_network_finality.py"
    assert task["evidence_ledger"] == "/out/run/gates.jsonl"
    assert "same candidate revision" in task["evidence"]
