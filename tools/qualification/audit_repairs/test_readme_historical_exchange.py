"""Offline source proof for readme-premerge-network; no runtime certification."""

import ast
import json
from pathlib import Path
import re
import shlex
import tomllib
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[3]
NETWORK_PAGE = ROOT / "docs/readme/NETWORK.md"
README = NETWORK_PAGE.read_text(encoding="utf-8")
PUBLIC_RPC = (ROOT / "docs/readme/PUBLIC-RPC.md").read_text(encoding="utf-8")
RECORD = ROOT / "spec/layerx-merge/programme/records/tools/qualification/audit_repairs/repair_22_33_581.kvx"


def source(path):
    return (ROOT / path).read_text(encoding="utf-8")


def section(heading, level=3):
    """Read a section without treating shell comments as Markdown headings."""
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


def test_readme_one_paxd_network_with_embedded_kernel_and_block_finality():
    overview = section("What is Paxeer X Network?", 2)
    for fact in (
        "The LayerX kernel runs inside every `paxd` node.",
        "EVM chain ID **125** (`0x7d`)",
        "It executes each transaction when it arrives, assigns the next position "
        "in one global sequence, returns a signed execution receipt and builds "
        "each block.",
        "Validators check that block and commit it.",
        "A receipt is final when the validators commit its block.",
        "A receipt is final when the validators commit its block.",
        "A receipt is final once its block is committed",
        "A signed execution receipt can arrive before that commitment",
        "no separate kernel daemon, sequencer service or checkpoint deployment",
        "External checkpoint settlement is retired",
    ):
        assert fact in overview, fact
    assert "The former unified router and its prefixed RPC routes are retired" in PUBLIC_RPC
    assert "The node serves the `px` namespace at the root path, answering from node state" in PUBLIC_RPC
    assert "app.LayerXHost, err = NewHost(" in source("node/app.go")
    assert 'import "C"' in source("modules/lxphost/host.go")
    assert "var _ tmtypes.SequencerSource = (*ConsensusSource)(nil)" in source(
        "node/sequencer/consensus_source.go"
    )
    for stale in (
        r"\blayerxd\b",
        r"two (?:execution )?domains",
        r"merge (?:is|remains) (?:only )?(?:proposed|draft|a draft)",
        r"kernel still runs separately",
    ):
        assert not re.search(stale, README, re.I), stale
    topology = re.findall(r"```mermaid\n(.*?)\n```", overview, re.S)
    assert len(topology) == 1
    for fact in (
        "subgraph Network[Paxeer X / EVM chain 125]",
        "subgraph Node[paxd]",
        "RPC --> Order --> Host --> Native",
        "Validators -->|Commit| State",
    ):
        assert fact in topology[0], fact


def test_readme_chain_125_probe_and_api1_through_api14_use_root_json_rpc():
    assert "api7.mainnet-beta.paxeer.network" not in PUBLIC_RPC
    quickstart = section("Quick start: connect to chain 125")
    for fact in (
        "Use `api1` through `api14.mainnet-beta.paxeer.network` or",
        "`api-mainnet-beta.paxeer.network`, all at the root path",
        "node.hyperpaxeer.com` is only the hpx library mirror, never a JSON-RPC endpoint",
    ):
        assert fact in PUBLIC_RPC, fact
    for fact in (
        "Set `PAXEER_RPC_URL` to a node root URL",
        "Send HTTPS JSON-RPC requests to the root path without a route suffix",
        "compare `eth_blockNumber`",
    ):
        assert fact in quickstart, fact
    blocks = re.findall(r"```sh\n(.*?)\n```", quickstart, re.S)
    assert len(blocks) == 1
    argv = shlex.split(blocks[0].split("\n# Expected result:")[0].replace("\\\n", " "))
    assert argv[0] == "curl"
    assert argv[argv.index("--max-time") + 1] == "10"
    assert argv[argv.index("-H") + 1] == "Content-Type: application/json"
    assert json.loads(argv[argv.index("-d") + 1]) == {
        "jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []
    }
    assert '# Expected result: "0x7d"' in blocks[0]
    hosts = {f"api{i}.mainnet-beta.paxeer.network" for i in range(1, 15) if i != 7}
    hosts.add("api-mainnet-beta.paxeer.network")
    urls = [urlsplit(url) for url in re.findall(r"https?://[^\s`<>)]+", PUBLIC_RPC)]
    rpc_urls = [url for url in urls if url.hostname in hosts]
    assert {url.hostname for url in rpc_urls} == hosts
    assert all(url.scheme == "https" and url.path in ("", "/") for url in rpc_urls)
    assert argv[argv.index("-sS") + 1] == "$PAXEER_RPC_URL"
    assert 'if path == "" {\n\t\treturn r.URL.Path == "/"' in source("rpc/rpcstack.go")


def test_readme_transaction_receipt_path_matches_producer_transport_consumer():
    flow = section("Submit a transaction and follow its committed receipt")
    for fact in (
        "secp256k1 EIP-1559 transaction for chain ID `125`",
        "`eth_sendRawTransaction`", "transaction hash",
        "accepts on the node's integrated sequencing path or forwards",
        "durable WAL acknowledgement", "Receipt order is proposal order",
        "`pax_sequencerReceipt`", "`submitted` has no execution receipt yet",
        "`receipted` includes signed execution evidence",
        "`committed` additionally names the block", "`MsgSequenceBatch`",
        "Wait for `committed` and authenticate the block commitment",
        "`eth_getTransactionReceipt`", "inspect its status and logs",
        "commitment does not mean execution succeeded",
        "`eth_call` at an explicit committed height",
    ):
        assert fact in flow, fact
    send = source("rpc/send.go")
    assert "return hash, s.acceptOnSequencer(ctx, tx)" in send
    assert "return s.forwardToSequencer(ctx, hash, input)" in send
    assert "s.sendConfig.Sequencer.Accept(txbz)" in send
    release = source("node/sequencer/accepter.go")
    assert release.index("a.rep.Release(context.Background(), &wal.Accept{") < release.index(
        "a.src.Record(common.Hash(acc.ActivityID), send)"
    )
    receipt = source("rpc/sequencer_receipt.go")
    assert 'const SequencerReceiptMethod = "pax_sequencerReceipt"' in receipt
    assert re.findall(r'Rung\w+ Rung = "(\w+)"', receipt) == [
        "submitted", "receipted", "committed"
    ]
    assert "a.coveringHeight(decoded.GlobalSequence, decoded.ResultingStateRoot, uint64(view.Height))" in receipt
    assert "result.Rung, result.BlockNumber, result.BlockHash = RungCommitted" in receipt
    sequence = re.findall(r"```mermaid\n(.*?)\n```", flow, re.S)
    assert len(sequence) == 1
    events = (
        "eth_sendRawTransaction(signed chain-125 bytes)",
        "Execute, sign receipt, durably acknowledge WAL",
        "Release signed execution receipt", "receipted (execution evidence)",
        "Propose MsgSequenceBatch in receipt order", "Commit block",
        "committed, blockNumber, blockHash",
    )
    positions = [sequence[0].index(event) for event in events]
    assert positions == sorted(positions)


def test_readme_custody_and_checkpoint_executors_are_retired_refusal_surfaces():
    native = section("EVM and Native Precompiles")
    for fact in (
        "`layerxVerify` (`0x1012`) and `layerxCustody` (`0x1013`)",
        "retired at the merge", "`layerxAnchor` (`0x1014`) rejects writes",
        "historical views retire at `v7.0-anchor-store-delete`",
        "retired refusal surfaces", "not active funding or checkpoint executors",
        "`LXP_MODULE_DISABLED`", "archive-only",
        "External checkpoint registration, guarantor attestations and the L0–L4 settlement ladder are retired",
        "archived formats add no settlement step to current block finality",
    ):
        assert fact in native, fact
    assert 'pcommon.RetiredRevert("layerxVerify")' in source(
        "precompiles/layerxverify/layerxverify.go"
    )
    assert "if p.keeper.Retired(ctx)" in source("precompiles/layerxcustody/layerxcustody.go")
    anchor = source("precompiles/layerxanchor/layerxanchor.go")
    assert "!isView(method.Name) && pcommon.RetiredAt(ctx, p.upgrades(), pcommon.MergeUpgrade" in anchor
    assert "pcommon.RetiredAt(ctx, p.upgrades(), StoreDeleteUpgrade" in anchor


def test_readme_build_and_upgrade_guidance_use_merged_paxd():
    build = section("Build")
    for fact in (
        "make paxd-build", "build/liblayerx.a",
        "programs/target/release/liblayerx_programs_sandbox.a",
        "./build/paxd version", './build/paxd start --home "$PAXD_HOME"',
        "operator-provided genesis and consensus chain identifier",
        "running network entry point is `paxd`",
    ):
        assert fact in build, fact
    makefile = source("Makefile")
    assert "\npaxd-native-libs: $(LIBRARY) programs-release-build evmone-lib\n" in makefile
    assert "\npaxd-build: paxd-native-libs\n" in makefile
    assert "-o ./build/paxd ./daemon/paxd" in source("chain.mk")
    release = section("Releases and Network Upgrades")
    for fact in (
        "executes kernel activity inside `paxd`",
        "validators commit it in the same block", "`v7.0` merge handler activates",
        "retires the old custody/checkpoint write paths",
    ):
        assert fact in release, fact


def test_readme_native_perps_and_historical_exchange_are_distinguished():
    native = section("EVM and Native Precompiles")
    assert "serves `perps` at `0x1015` in place of the earlier `layerxExchange`" in native
    assert "Constructor and ABI inventories include historical versions" in native
    assert "select the interface for the upgrade active at the queried height" in native
    assert "Paxeer Xtrades trading workspace" in README
    assert "apps/perps/README.md" in README
    record = tomllib.loads(RECORD.read_text(encoding="utf-8"))
    request = record["wiring"]["historical_exchange_replay"]
    assert request["path"] == "README.md"
    assert request["owner_domain"] == 17
    assert request["owner_task"] == "22.31.470"
    assert request["request"] == (
        "README.md | domain 17 / task 22.31.470: explicitly label retained exchange replay "
        "as historical, distinct from current native perps at 0x1015."
    )
    explicit_history = re.search(
        r"historical exchange replay|exchange replay.{0,80}historical", README, re.I
    )
    missing = [] if explicit_history else ["historical_exchange_replay"]
    assert record["repair"]["missing_facts"] == missing
    assert record["repair"]["wiring_requests"] == [request["request"]]


def test_repair_record_maps_finding_to_checks_and_private_revision_evidence():
    record = tomllib.loads(RECORD.read_text(encoding="utf-8"))
    finding = record["finding"]["readme-premerge-network"]
    assert finding["audit"] == "22.30.16"
    assert finding["file"] == "README.md"
    assert finding["status"] == "source_facts_verified_with_wiring_request"
    declared = {
        node.name for node in ast.parse(Path(__file__).read_text(encoding="utf-8")).body
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")
    }
    assert set(finding["tests"]) == declared
    task = record["repair"]
    assert task["task"] == "22.33.581"
    assert isinstance(task["readme_sha256"], str)
    assert re.fullmatch(r"[0-9a-f]{64}", task["readme_sha256"])
    assert task["verify_cmd"] == "python3 -m pytest -q tools/qualification/audit_repairs/test_readme_historical_exchange.py"
    assert task["evidence_ledger"] == "/out/run/gates.jsonl"
    assert "same candidate revision" in task["evidence"]
    assert "not executed" in task["review_only"]
    assert "No baseline verification was run" in task["baseline"]
