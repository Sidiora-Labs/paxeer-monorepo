#!/usr/bin/env python3
"""Qualify pool transactions and the goal-2 plan on native loopback replicas."""

import argparse
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).with_name("fixtures")
SCENARIOS = ("stage1_first_of_kind", "pricefeed_v2", "aggregate_log", "first_in_block", "pmmmath")
PHASES = ("before", "crossing", "after")
FORMS = ("sequencer", "follower_fast", "follower_ordinary")
SCHEMA = "evoswap-first-of-kind/1"
STAGE2_CASES = {
    "v1-compatible-and-first-read", "round-all-fields", "rounds-order-and-duplicates",
    "rounds-64", "rounds-empty", "rounds-65-refused", "unknown-market-refused",
    "unlisted-market-refused", "unlisted-batch-refused", "stable-market-append",
}
POOL_CASES = {
    "pool-count", "pool-id-oracle", "pool-id-cl", "pool-class-oracle", "pool-class-cl",
    "pool-key-oracle", "pool-key-cl", "pool-slot0", "pool-liquidity", "pool-oracle-state",
    "pool-quote-0-0", "pool-quote-0-1", "pool-quote-1-0", "pool-quote-1-1",
}
POOL_RPC_CHECKS = {
    "paging", "oracle-detail", "cl-detail", "quotes", "invalid-params", "unknown-pool",
    "unconfigured", "malformed-response", "read-only",
}
HANDOFF_DIGESTS = {
    "bytecode.json": "68b5664fb09b9c8e8f6a1bbc40e41d7db3db1192f77db43f6a67810eb0f7e010",
    "transactions.json": "7091779ea31a31c56b82fa28bba17f54419213cebd1a3878f4e394734b53b94d",
    "expected.json": "b49b79a002a7eabe483df0a75195a994bc089db2914efa4306a8476f368994d1",
}


class QualificationError(ValueError):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load_handoff(directory=FIXTURES):
    """Check the hand-off's bytes, references, receipts and complete coverage."""
    documents = {}
    for name, expected in HANDOFF_DIGESTS.items():
        data = (directory / name).read_bytes()
        if digest(data) != expected:
            raise QualificationError("H2 digest mismatch: " + name)
        document = json.loads(data)
        if document.get("schema") != SCHEMA:
            raise QualificationError("unsupported H2 schema: " + name)
        documents[name] = document
    bytecode, transactions, expected = (documents[name] for name in HANDOFF_DIGESTS)
    if bytecode.get("contractVersion") != "1.1.0" or transactions.get("chainId") != 125 or expected.get("chainId") != 125:
        raise QualificationError("H2 contract version or chain id differs")
    for name in ("bytecode", "transactions"):
        if expected.get(name + "Digest") != "sha256:" + HANDOFF_DIGESTS[name + ".json"]:
            raise QualificationError("H2 cross-file digest differs")
    blobs = bytecode.get("blobs", {})
    for reference, value in blobs.items():
        if not re.fullmatch(r"0x(?:[0-9a-fA-F]{2})+", value) or reference != "sha256:" + digest(bytes.fromhex(value[2:])):
            raise QualificationError("H2 bytecode blob differs from its reference")
    operations = transactions.get("operations", [])
    receipts = expected.get("receipts", [])
    txs = [op for op in operations if op.get("op") == "transaction"]
    if not txs or len(txs) != len(receipts):
        raise QualificationError("H2 transaction and receipt counts differ")
    for index, (operation, receipt) in enumerate(zip(txs, receipts)):
        tx = operation["tx"]
        if int(tx["nonce"], 16) != transactions["initialNonce"] + index or tx["from"].lower() != transactions["sender"].lower():
            raise QualificationError("H2 sender or nonce sequence differs")
        if operation["kind"] != receipt["kind"] or receipt.get("status") not in (0, 1):
            raise QualificationError("H2 receipt does not describe its transaction")
        if "dataRef" in tx and tx["dataRef"] not in blobs:
            raise QualificationError("H2 transaction references absent bytecode")
    for operation in operations:
        if operation["op"] == "rpc":
            if operation.get("method") not in ("anvil_setCode", "evm_setNextBlockTimestamp", "evm_mine"):
                raise QualificationError("unsupported H2 fixture operation")
            if operation["method"] == "anvil_setCode" and operation["params"][1]["bytecodeRef"] not in blobs:
                raise QualificationError("H2 fixture references absent bytecode")
        elif operation["op"] != "transaction":
            raise QualificationError("unsupported H2 operation")
    native = {tx["kind"] for tx in transactions.get("nativeTransactions", [])}
    if native != set(expected.get("nativeOnly", [])) or native != set(expected.get("nativeRules", {})):
        raise QualificationError("H2 native transaction coverage differs")
    transaction_kinds = {op["kind"].split(":", 1)[0] for op in txs}
    covered = transaction_kinds | native
    if not set(transactions.get("firstOfKind", {})) <= covered or set(expected.get("coverage", [])) != transaction_kinds:
        raise QualificationError("H2 first-of-kind coverage is incomplete")
    return documents


def check_comparison(report, expected_count):
    """Parity is necessary; every transaction must also have an actual receipt."""
    forms = report.get("forms", [])
    if [form.get("name") for form in forms] != list(FORMS):
        raise QualificationError("applycheck must return all three forms in order")
    if report.get("comparison", {}).get("equal") is not True:
        raise QualificationError("applycheck reported a difference")
    if type(report.get("height")) is not int or report.get("committed_height") != report["height"] - 1:
        raise QualificationError("applycheck checkpoint height differs")
    reference = forms[0]
    for form in forms:
        if form.get("error") or form.get("panic") or not re.fullmatch(r"[0-9a-fA-F]{64}", form.get("app_hash", "")):
            raise QualificationError("applycheck execution did not finish")
        results = form.get("results", [])
        if len(results) != expected_count or not results:
            raise QualificationError("applycheck transaction count differs")
        if results != reference["results"] or form["app_hash"] != reference["app_hash"]:
            raise QualificationError("applycheck results or state hashes differ")
        if form["name"] == "follower_fast" and form.get("engine_library") != "loaded":
            raise QualificationError("fast follower did not load the native execution library")
        for result in results:
            reverted = result.get("status") == 0
            expected_code = 45 if reverted else 0
            if type(result.get("code")) is not int or result["code"] != expected_code or result.get("receipt_error"):
                raise QualificationError("transaction admission or receipt failed")
            if reverted and (result.get("codespace") != "sdk" or not (result.get("receipt") or {}).get("vm_error")):
                raise QualificationError("expected EVM refusal lacks its native error receipt")
            if "status" in result and (type(result["status"]) is not int or result["status"] not in (0, 1) or not result.get("receipt")):
                raise QualificationError("EVM transaction lacks a receipt")
    return forms


def check_refusal(logs, prefix):
    if len(logs) != 1:
        raise QualificationError("refusal probe did not emit exactly one result")
    data = base64.b64decode(logs[0].get("data", ""), validate=True)
    if len(data) < 100 or data[:32] != bytes(32) or data[32:36] != bytes.fromhex("08c379a0"):
        raise QualificationError("native refusal is not Error(string)")
    offset = int.from_bytes(data[36:68], "big")
    length = int.from_bytes(data[68:100], "big")
    if offset != 32 or length > len(data) - 100 or not data[100:100 + length].decode().startswith(prefix):
        raise QualificationError("native refusal code differs")


def check_round_order(cases):
    by_kind = {case["kind"]: case for case in cases}
    single = bytes.fromhex(by_kind["round-all-fields"].get("probe", ""))
    batch = bytes.fromhex(by_kind["rounds-order-and-duplicates"].get("probe", ""))
    success = (1).to_bytes(32, "big")
    if len(single) != 352 or single[:32] != success or single[32:] == bytes(320):
        raise QualificationError("round-order oracle lacks a reported round")
    expected = (success + (32).to_bytes(32, "big") + (4).to_bytes(32, "big")
                + bytes(320) + single[32:] + bytes(320) + single[32:])
    if batch != expected:
        raise QualificationError("round-order oracle must distinguish order and duplicates")


def validate_evidence(directory, selected):
    """Require the complete matrix and semantic assertions, including native PAX."""
    matrix = {}
    for path in sorted(directory.glob("evidence-*.json")):
        record = json.loads(path.read_text())
        key = (record.get("scenario"), record.get("phase"), record.get("first_in_block"))
        if key in matrix:
            raise QualificationError("duplicate qualification evidence")
        blocks = record.get("blocks", [])
        if not blocks:
            raise QualificationError("qualification evidence contains no blocks")
        heights = []
        kinds = set()
        executed = []
        for block in blocks:
            cases = block.get("cases", [])
            executed.extend(cases)
            forms = check_comparison(block.get("applycheck", {}), len(cases))
            for form in forms:
                for case, result in zip(cases, form["results"]):
                    kinds.add(case["kind"].split(":", 1)[0])
                    if "status" in case and result.get("status") != case["status"]:
                        raise QualificationError("transaction status differs: " + case["kind"])
                    if "probe" in case:
                        logs = result.get("logs", [])
                        if len(logs) != 1 or base64.b64decode(logs[0].get("data", ""), validate=True) != bytes.fromhex(case["probe"]):
                            raise QualificationError("native read differs: " + case["kind"])
                    if case.get("refusal"):
                        check_refusal(result.get("logs", []), case["refusal"])
            live = block.get("localnet", {})
            if live.get("equal") is not True or live.get("leader_hash") != live.get("follower_hash") or not live.get("leader_hash"):
                raise QualificationError("loopback replicas disagree")
            if record["scenario"] == "aggregate_log":
                if not POOL_CASES <= {case["kind"] for case in cases}:
                    raise QualificationError("pool applycheck evidence omits a behaviour")
                rpc = block.get("pool_rpc", {})
                if set(rpc) != {"leader", "follower"}:
                    raise QualificationError("pool RPC evidence omits a replica")
                for proof in rpc.values():
                    if (proof.get("height") != block["applycheck"]["height"]
                            or set(proof.get("checks", [])) != POOL_RPC_CHECKS):
                        raise QualificationError("pool RPC evidence is incomplete or at the wrong height")
            for case in cases:
                if case["kind"] in {"pax-native-settle", "pax-pointer-take", "pax-native-exact-out-refund"}:
                    proof = block.get("native_pax", {})
                    try:
                        before, after, gas, value, spent = (int(proof[key]) for key in
                            ("before_wei", "after_wei", "gas_wei", "value_wei", "spent_wei"))
                    except (KeyError, TypeError, ValueError):
                        raise QualificationError("native PAX balance evidence is missing") from None
                    if min(before, after, value) < 0 or gas <= 0 or before - after - gas != spent:
                        raise QualificationError("native PAX balance accounting differs")
                    if case["kind"] == "pax-pointer-take":
                        valid = value == 0 and spent < 0
                    else:
                        valid = 0 < spent <= value
                        if case["kind"] == "pax-native-exact-out-refund":
                            valid = 0 < spent < value
                    if not valid:
                        raise QualificationError("native PAX settlement or refund differs")
            heights.append(block["applycheck"]["height"])
        plan = record.get("plan_height")
        if record["scenario"] != "stage1_first_of_kind":
            offset = {"before": -1, "crossing": 0, "after": 1}[record["phase"]]
            if heights != [plan + offset]:
                raise QualificationError("stage-2 evidence is not at the plan boundary")
        elif record["phase"] == "before" and max(heights) >= plan:
            raise QualificationError("stage-1 pre-plan evidence crossed the plan")
        elif record["phase"] == "crossing" and not min(heights) < plan <= max(heights):
            raise QualificationError("stage-1 evidence did not cross the plan")
        elif record["phase"] == "after" and min(heights) <= plan:
            raise QualificationError("stage-1 post-plan evidence precedes activation")
        if record["scenario"] == "stage1_first_of_kind":
            handoff = load_handoff()
            expected_cases = [(receipt["kind"], receipt["status"])
                              for receipt in handoff["expected.json"]["receipts"]]
            expected_cases.extend((tx["kind"], 1) for tx in handoff["transactions.json"]["nativeTransactions"])
            if [(case["kind"], case.get("status")) for case in executed] != expected_cases:
                raise QualificationError("H2 execution does not match the complete ordered corpus")
            required = set(handoff["transactions.json"]["firstOfKind"])
            if not required <= kinds:
                raise QualificationError("first-of-kind evidence omits " + ", ".join(sorted(required - kinds)))
        elif record["scenario"] == "pmmmath":
            if not all(any(kind.startswith(name + "/") for kind in kinds)
                       for name in ("pmm-integrate", "pmm-solve-trade", "pmm-solve-target", "oracle-swap")):
                raise QualificationError("maths evidence omits a method")
            if not {"delegatecall-refused", "malformed-maths-call"} <= kinds:
                raise QualificationError("maths evidence omits refusals")
        elif not STAGE2_CASES <= kinds:
            raise QualificationError("stage-2 evidence omits a behaviour")
        if record.get("semantic_checks") is not True:
            raise QualificationError("semantic assertions did not complete")
        matrix[key] = record
    required = {(scenario, phase, enabled) for scenario in selected for phase in PHASES
                for enabled in ((False, True) if scenario != "stage1_first_of_kind" else (False,))}
    if set(matrix) != required:
        raise QualificationError("qualification matrix is incomplete")
    return {"schema": "pools-qualification/1", "completed": True, "equal": True,
            "scenarios": list(selected), "runs": len(matrix),
            "blocks": sum(len(record["blocks"]) for record in matrix.values()),
            "handoff_digests": HANDOFF_DIGESTS,
            "native_source_sha256": digest(NATIVE_RUNNER.encode())}


def validate_qualification(directory, selected):
    """Validate the complete run, then its scenario-specific ABI oracles."""
    report = validate_evidence(directory, selected)
    for path in sorted(directory.glob("evidence-*.json")):
        record = json.loads(path.read_text())
        if record["scenario"] in {"pricefeed_v2", "aggregate_log", "first_in_block"} and record["phase"] != "before":
            for block in record["blocks"]:
                check_round_order(block["cases"])
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--localnet", action="store_true", help="Use disposable native replicas on loopback")
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--all", action="store_true")
    selection.add_argument("--scenario", choices=SCENARIOS)
    parser.add_argument("--output", type=Path, default=ROOT / ".logs/pools-qualification")
    parser.add_argument("--timeout", type=float, default=2400)
    args = parser.parse_args(argv)
    if not args.localnet:
        parser.error("qualification requires --localnet")
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("timeout must be positive and finite")
    selected = SCENARIOS if args.all else (args.scenario,)
    try:
        load_handoff()
        output = args.output.resolve()
        if not output.is_relative_to(ROOT):
            raise QualificationError("qualification output must be inside the repository")
        output.mkdir(parents=True, exist_ok=True)
        run = Path(tempfile.mkdtemp(prefix="run-", dir=output))
        (run / "native_test.go").write_text(NATIVE_RUNNER)
        config = {"root": str(ROOT), "fixtures": str(FIXTURES), "output": str(run), "scenarios": list(selected)}
        (run / "config.json").write_text(json.dumps(config) + "\n")
        (run / "tmp").mkdir()
        command = ["go", "test", "-count=1", "-v", "-timeout=" + str(math.ceil(args.timeout)) + "s",
                   str(run / "native_test.go"), "-args", "-qualification", str(run / "config.json")]
        provenance = {"schema": "pools-qualification/1", "completed": False, "equal": False,
                      "command": command, "native_source_sha256": digest(NATIVE_RUNNER.encode()),
                      "handoff_digests": HANDOFF_DIGESTS, "native_log": str(run / "native.log")}
        (run / "qualification.json").write_text(json.dumps(provenance, indent=2) + "\n")
        print("report=" + str(run / "qualification.json"), flush=True)
        with (run / "native.log").open("wb") as log:
            process = subprocess.Popen(command, cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log,
                                       stderr=subprocess.STDOUT, start_new_session=True,
                                       env=dict(os.environ, TMPDIR=str(run / "tmp")))
            try:
                code = process.wait(timeout=args.timeout + 30)
            except (subprocess.TimeoutExpired, KeyboardInterrupt):
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                raise QualificationError("native qualification timed out or was interrupted; see " + str(run / "native.log")) from None
        shutil.rmtree(run / "tmp")
        provenance["native_exit_code"] = code
        (run / "qualification.json").write_text(json.dumps(provenance, indent=2) + "\n")
        if code:
            raise QualificationError("native qualification failed (exit " + str(code) + "); see " + str(run / "native.log"))
        report = dict(provenance, **validate_qualification(run, selected))
        (run / "qualification.json").write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report), flush=True)
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        message = str(error) if isinstance(error, QualificationError) else "invalid inputs or native qualification unavailable"
        print("pools-qualification: " + message, file=sys.stderr)
        return 2


# The native bridge uses the application's exported fixture, sequencing and
# applycheck interfaces. Its source is materialized beside the evidence so the
# exact executable checks remain reviewable with each run.
NATIVE_RUNNER = r'''package qualification

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmconfig "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/config"
	tmcrypto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/crypto"
	tmbytes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/libs/bytes"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/rpc/coretypes"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	tmversion "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/version"
	native "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/artifacts/native"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	feedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	feedabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed/abi"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	evmrpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	sdkclient "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	codectypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec/types"
	sdked25519 "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/ed25519"
	sdksecp "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	sdkerrors "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/errors"
	authtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/types"
	banktypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/bank/types"
	slashingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/slashing/types"
	stakingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tests/occ/utils"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
	"github.com/spf13/viper"
	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"
)

var configPath = flag.String("qualification", "", "Qualification configuration")
var pax = common.HexToAddress("0x7D4B7B8CA7E1a24928Bb96D59249c7a5bd1DfBe6")
var feed = common.HexToAddress("0x1020")
var mathAddress = common.HexToAddress("0x101f")
var probeAddress = common.HexToAddress("0x20001")
var poolManager = common.HexToAddress("0x40001")
var poolQuoter = common.HexToAddress("0x40002")
var brokenPoolManager = common.HexToAddress("0x40003")
var oraclePoolID = common.HexToHash("0x1234")
var clPoolID = common.HexToHash("0x5678")

type configuration struct {
	Root, Fixtures, Output string
	Scenarios              []string
}
type operation struct {
	Op, Kind, Method string
	Params           []json.RawMessage
	Tx               map[string]string
}
type handoff struct {
	Operations         []operation
	NativeTransactions []map[string]interface{}
}
type bytecodes struct {
	Blobs     map[string]string
	Contracts map[string]struct{ Address string }
}
type expectedReceipt struct {
	Kind            string
	Status          uint32
	ContractAddress *string
	Logs            []struct {
		Address, Data string
		Topics        []string
	}
}
type expectations struct{ Receipts []expectedReceipt }
type testCase struct {
	Kind     string  `json:"kind"`
	Status   *uint32 `json:"status,omitempty"`
	Probe    *string `json:"probe,omitempty"`
	Refusal  string  `json:"refusal,omitempty"`
	expected *expectedReceipt
}
type blockEvidence struct {
	Cases      []testCase              `json:"cases"`
	Applycheck *app.ApplyCheckReport   `json:"applycheck"`
	Localnet   map[string]interface{}  `json:"localnet"`
	NativePAX  map[string]string       `json:"native_pax,omitempty"`
	PoolRPC    map[string]poolRPCProof `json:"pool_rpc,omitempty"`
}
type poolRPCProof struct {
	Height int64    `json:"height"`
	Checks []string `json:"checks"`
}
type evidence struct {
	Scenario       string          `json:"scenario"`
	Phase          string          `json:"phase"`
	FirstInBlock   bool            `json:"first_in_block"`
	PlanHeight     int64           `json:"plan_height"`
	Blocks         []blockEvidence `json:"blocks"`
	SemanticChecks bool            `json:"semantic_checks"`
}
type preparer struct {
	sequencer.ApplyCheck
	setup func(*app.App, sdk.Context)
	plan  int64
	open  bool
}

func (s preparer) PrepareApplyCheckState(a *app.App, height int64) error {
	if err := s.ApplyCheck.PrepareApplyCheckState(a, height); err != nil {
		return err
	}
	if s.setup != nil {
		ctx, write := a.NewUncachedContext(false, tmproto.Header{Height: height, ChainID: "pax-test"}).CacheContext()
		s.setup(a, ctx)
		write()
	}
	if height == s.plan {
		ctx := a.NewUncachedContext(false, tmproto.Header{Height: height, ChainID: "pax-test"})
		if err := a.UpgradeKeeper.ScheduleUpgrade(ctx, upgradetypes.Plan{Name: app.GOAL2_PLAN_NAME, Height: height, Info: fmt.Sprintf(`{"first_in_block":%t}`, s.open)}); err != nil {
			return err
		}
	}
	_, err := a.CommitMultiStore().GetWorkingHash()
	return err
}

type network struct {
	t         *testing.T
	home      string
	key       *ecdsa.PrivateKey
	payer     common.Address
	account   sdk.AccAddress
	feeders   []utils.TestAcct
	operators []sdk.ValAddress
	sequence  preparer
	checkLogs bool
	nonce     uint64
	at        time.Time
}

func readJSON(t *testing.T, path string, into interface{}) {
	t.Helper()
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(data, into))
}
func writeJSON(t *testing.T, path string, value interface{}) {
	t.Helper()
	data, err := json.MarshalIndent(value, "", "  ")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, append(data, '\n'), 0600))
}
func bi(value int64) *big.Int { return big.NewInt(value) }
func words(values ...*big.Int) []byte {
	var out []byte
	for _, value := range values {
		out = append(out, common.LeftPadBytes(value.Bytes(), 32)...)
	}
	return out
}
func u(value uint64) *big.Int     { return new(big.Int).SetUint64(value) }
func status(value uint32) *uint32 { return &value }
func ordinary(a *app.App, at time.Time, txs [][]byte) *abci.RequestFinalizeBlock {
	height := a.LastBlockHeight()
	ctx := a.NewUncachedContext(false, tmproto.Header{Height: height})
	history, found := a.StakingKeeper.GetHistoricalInfo(ctx, height)
	if !found {
		panic("committed block header is unavailable")
	}
	var validators []*tmtypes.Validator
	var votes []abci.VoteInfo
	for _, val := range a.StakingKeeper.GetLastValidators(ctx) {
		public, err := val.TmConsPublicKey()
		if err != nil {
			panic(err)
		}
		key, err := tmcrypto.PubKeyFromProto(public)
		if err != nil {
			panic(err)
		}
		power := a.StakingKeeper.GetLastValidatorPower(ctx, val.GetOperator())
		validators = append(validators, tmtypes.NewValidator(key, power))
		votes = append(votes, abci.VoteInfo{Validator: abci.Validator{Address: key.Address(), Power: power}, SignedLastBlock: true})
	}
	set := tmtypes.NewValidatorSet(validators)
	header := history.Header
	header.Version = tmversion.Consensus{Block: tmversion.BlockProtocol}.ToProto()
	if p := a.GetConsensusParams(ctx); p != nil && p.Version != nil {
		header.Version.App = p.Version.AppVersion
	}
	header.ChainID, header.Height, header.Time = "pax-test", height+1, at
	header.ProposerAddress, header.AppHash = set.GetProposer().Address, bytes.Clone(a.LastCommitID().Hash)
	header.LastBlockId = a.LastBlockID()
	header.ValidatorsHash, header.NextValidatorsHash = set.Hash(), set.Hash()
	header.DataHash, header.LastCommitHash = nil, nil
	return &abci.RequestFinalizeBlock{Header: &header, Txs: txs, DecidedLastCommit: abci.CommitInfo{Votes: votes}}
}
func hashBlock(req *abci.RequestFinalizeBlock) {
	txs := make(tmtypes.Txs, len(req.Txs))
	for i, tx := range req.Txs {
		txs[i] = tx
	}
	req.Header.DataHash = txs.Hash()
	h, err := tmtypes.HeaderFromProto(req.Header)
	if err != nil {
		panic(err)
	}
	req.Hash = h.Hash()
}

func bootstrap(t *testing.T, plan int64, open, nativePAX bool) *network {
	t.Helper()
	app.EnableOCC = false
	a := app.Setup(t, true, true, false, func(ba *baseapp.BaseApp) { ba.SetOccEnabled(false); ba.SetConcurrencyWorkers(1) })
	genesis := app.NewDefaultGenesisState(app.MakeEncodingConfig().Marshaler)
	var validators []stakingtypes.Validator
	var delegations []stakingtypes.Delegation
	n := &network{t: t, at: time.Unix(1800000000-1, 0).UTC()}
	for i := 0; i < 4; i++ {
		public := sdked25519.GenPrivKey().PubKey()
		any, err := codectypes.NewAnyWithValue(public)
		require.NoError(t, err)
		operator := sdk.ValAddress(public.Address())
		n.operators = append(n.operators, operator)
		validators = append(validators, stakingtypes.Validator{OperatorAddress: operator.String(), ConsensusPubkey: any,
			Status: stakingtypes.Bonded, Tokens: sdk.NewInt(1000000), DelegatorShares: sdk.OneDec(),
			UnbondingTime: time.Unix(0, 0).UTC(), Commission: stakingtypes.NewCommission(sdk.ZeroDec(), sdk.ZeroDec(), sdk.ZeroDec()), MinSelfDelegation: sdk.ZeroInt()})
		delegations = append(delegations, stakingtypes.NewDelegation(sdk.AccAddress(n.operators[0]), operator, sdk.OneDec()))
	}
	account := authtypes.NewBaseAccount(sdk.AccAddress(n.operators[0]), nil, 0, 0)
	genesis[authtypes.ModuleName] = a.AppCodec().MustMarshalJSON(authtypes.NewGenesisState(authtypes.DefaultParams(), []authtypes.GenesisAccount{account}))
	genesis[stakingtypes.ModuleName] = a.AppCodec().MustMarshalJSON(stakingtypes.NewGenesisState(stakingtypes.DefaultParams(), validators, delegations))
	bond := sdk.NewCoins(sdk.NewInt64Coin(sdk.DefaultBondDenom, 4000000))
	genesis[banktypes.ModuleName] = a.AppCodec().MustMarshalJSON(banktypes.NewGenesisState(banktypes.DefaultParams(),
		[]banktypes.Balance{{Address: authtypes.NewModuleAddress(stakingtypes.BondedPoolName).String(), Coins: bond}}, bond, nil, nil))
	encoded, err := json.Marshal(genesis)
	require.NoError(t, err)
	_, err = a.InitChain(t.Context(), &abci.RequestInitChain{Time: n.at, ChainId: "pax-test", InitialHeight: 1,
		ConsensusParams: app.DefaultConsensusParams, AppStateBytes: encoded})
	require.NoError(t, err)
	ctx := a.NewContext(false, tmproto.Header{Height: 1, ChainID: "pax-test", Time: n.at, ProposerAddress: n.operators[0]})
	w := &app.TestWrapper{App: a, Ctx: ctx}
	w.SetT(t)
	require.Equal(t, int64(125), a.EvmKeeper.ChainID(ctx).Int64(), "H2 EVM chain id")
	for _, validator := range validators {
		address, err := validator.GetConsAddr()
		require.NoError(t, err)
		a.SlashingKeeper.SetValidatorSigningInfo(ctx, address, slashingtypes.NewValidatorSigningInfo(address, 1, 0, time.Unix(0, 0), false, 0))
	}
	// Public development-account fixture used by the handed-off signed quotes.
	n.key, err = crypto.HexToECDSA("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80")
	require.NoError(t, err)
	n.payer = crypto.PubkeyToAddress(n.key.PublicKey)
	private := &sdksecp.PrivKey{Key: common.LeftPadBytes(n.key.D.Bytes(), 32)}
	n.account = sdk.AccAddress(private.PubKey().Address())
	a.EvmKeeper.SetAddressMapping(ctx, n.account, n.payer)
	w.FundAcc(n.account, sdk.NewCoins(sdk.NewInt64Coin("uhpx", 1000000000000000000)))
	for _, operator := range n.operators {
		signer := utils.NewSigner()
		n.feeders = append(n.feeders, signer)
		w.FundAcc(signer.AccountAddress, sdk.NewCoins(sdk.NewInt64Coin("uhpx", 1000000000)))
		_, _, err := a.PricefeedKeeper.RegisterFeedKey(ctx, operator, signer.PublicKey.Bytes())
		require.NoError(t, err)
	}
	params := feedtypes.DefaultParams(feedtypes.DefaultAuthority())
	params.MinSources = 4
	if nativePAX {
		// H2 keeps the source fresh while advancing its timestamp age to
		// exercise the pool's own staleness transition and reason code.
		params.MaxPriceAgeMs = 60000
	}
	for i, symbol := range []string{"USDC", "USDT", "USDL"} {
		params.Markets = append(params.Markets, feedtypes.Market{ID: uint64(18 + i), Symbol: symbol, ChainflowSymbol: symbol,
			MinPrice: sdk.OneInt(), MaxPrice: sdk.NewIntWithDecimal(1, 30), Enabled: true})
	}
	require.NoError(t, a.PricefeedKeeper.SetParams(ctx, params))
	a.UpgradeKeeper.SetDone(ctx, app.V6120Upgrade)
	a.UpgradeKeeper.SetDone(ctx, app.MergeUpgrade)
	require.NoError(t, a.SequencerKeeper.SetActivationHeight(ctx, 2))
	key, err := sequencer.NewApplyCheckReceiptKey()
	require.NoError(t, err)
	n.sequence = preparer{ApplyCheck: sequencer.ApplyCheck{ReceiptKey: key}, plan: plan, open: open}
	consensus := a.GetConsensusParams(ctx)
	consensus.Block.MaxGas, consensus.Block.MaxGasWanted = 2000000000, 2000000000
	a.StoreConsensusParams(ctx, consensus)
	a.RefreshPrecompiles(ctx)
	if nativePAX {
		deployer := common.HexToAddress("0x30001")
		args, err := native.GetParsedABI().Pack("", "uhpx", "Paxeer", "PAX", uint8(6))
		require.NoError(t, err)
		_, err = a.EvmKeeper.CallEVM(ctx, deployer, nil, nil, append(native.GetBin(), args...))
		require.NoError(t, err)
		deployed := crypto.CreateAddress(deployer, 0)
		runtime := a.EvmKeeper.GetCode(ctx, deployed)
		require.NotEmpty(t, runtime)
		a.EvmKeeper.SetCode(ctx, pax, runtime)
		for slot := int64(0); slot < 12; slot++ {
			key := common.BigToHash(bi(slot))
			a.EvmKeeper.SetState(ctx, pax, key, a.EvmKeeper.GetState(ctx, deployed, key))
		}
		require.NoError(t, a.EvmKeeper.SetERC20NativePointer(ctx, "uhpx", pax))
	}
	path, err := a.UpgradeKeeper.GetUpgradeInfoPath()
	require.NoError(t, err)
	n.home = filepath.Dir(filepath.Dir(path))
	require.NoError(t, os.MkdirAll(filepath.Join(n.home, "config"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(n.home, "config/genesis.json"), []byte(`{"chain_id":"pax-test"}`), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(n.home, "config/app.toml"), []byte("[evm]\nhttp_enabled=false\nws_enabled=false\n"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(n.home, app.ApplyCheckMarker), nil, 0600))
	if !nativePAX {
		for i, operator := range n.operators {
			for _, id := range []uint64{0, 1, 18, 19, 20} {
				value := feedtypes.ObservationRecord{Sequence: 1, IndexPrice: sdk.NewInt(10000), MarkPrice: sdk.NewInt(10000),
					SourceTimestampMs: uint64(n.at.UnixMilli()), Height: 1}
				raw, err := json.Marshal(value)
				require.NoError(t, err)
				ctx.KVStore(a.GetKey(feedtypes.StoreKey)).Set(feedtypes.ObservationKey(id, operator), raw)
			}
			_ = i
		}
	}
	public, err := validators[0].TmConsPublicKey()
	require.NoError(t, err)
	consensusKey, err := tmcrypto.PubKeyFromProto(public)
	require.NoError(t, err)
	_, err = a.FinalizeBlock(t.Context(), &abci.RequestFinalizeBlock{Header: &tmproto.Header{ChainID: "pax-test", Height: 1, Time: n.at, ProposerAddress: consensusKey.Address()}})
	require.NoError(t, err)
	_, err = a.Commit(t.Context())
	require.NoError(t, err)
	require.NoError(t, a.Close())
	return n
}

func (n *network) open(home string) *app.App {
	opts := viper.New()
	opts.Set("chain-id", "pax-test")
	opts.Set(app.FlagSCEnable, true)
	opts.Set(app.FlagSSEnable, true)
	opts.Set(app.FlagSSBackend, "pebbledb")
	a := app.New(dbm.NewMemDB(), nil, true, map[int64]bool{}, home, 0, true, tmconfig.DefaultConfig().SetRoot(home),
		app.MakeEncodingConfig(), nil, opts, app.EmptyWasmOpts, nil,
		func(ba *baseapp.BaseApp) { ba.SetOccEnabled(false); ba.SetConcurrencyWorkers(1) })
	return a
}
func (n *network) sign(a *app.App, to *common.Address, value *big.Int, data []byte, gas uint64) []byte {
	tx, err := ethtypes.SignTx(ethtypes.NewTx(&ethtypes.LegacyTx{Nonce: n.nonce, To: to, Value: value, Data: data,
		Gas: gas, GasPrice: bi(500000000000)}), ethtypes.LatestSignerForChainID(a.EvmKeeper.ChainID(a.GetCheckCtx())), n.key)
	require.NoError(n.t, err)
	n.nonce++
	raw, err := tx.MarshalBinary()
	require.NoError(n.t, err)
	encoded, err := app.DecodeApplyCheckTransaction(hex.EncodeToString(raw))
	require.NoError(n.t, err)
	return encoded
}

// Each replica serves the real application over a loopback HTTP connection.
// Block headers carry the fixture's clock; consensus and production keys are not needed.
type Replica struct {
	App      *app.App
	Sequence *preparer
	Header   tmproto.Header
}

func (r *Replica) Apply(ctx context.Context, req abci.RequestFinalizeBlock) (*abci.ResponseFinalizeBlock, error) {
	r.Header = *req.Header
	if r.Sequence != nil {
		return r.Sequence.Execute(ctx, r.App, &req)
	}
	return r.App.FinalizeBlock(ctx, &req)
}
func serveReplica(t *testing.T, replica *Replica) (*gethrpc.Client, func()) {
	server := gethrpc.NewServer()
	require.NoError(t, server.RegisterName("replica", replica))
	listener := httptest.NewServer(server)
	transport := &http.Transport{Proxy: nil}
	client, err := gethrpc.DialHTTPWithClient(listener.URL, &http.Client{Transport: transport, Timeout: 120 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return fmt.Errorf("redirect refused") }})
	require.NoError(t, err)
	return client, func() { client.Close(); listener.Close(); transport.CloseIdleConnections(); server.Stop() }
}

func compareReceipt(t *testing.T, expected *expectedReceipt, result app.ApplyCheckResult) {
	t.Helper()
	require.Equal(t, expected.Status, *result.Status, expected.Kind)
	if expected.Kind == "setup" {
		return
	}
	if expected.ContractAddress != nil {
		require.Equal(t, strings.ToLower(*expected.ContractAddress), strings.ToLower(result.ContractAddress))
	}
	require.Len(t, result.Logs, len(expected.Logs), expected.Kind)
	for i, log := range expected.Logs {
		got := result.Logs[i]
		require.Equal(t, strings.ToLower(log.Address), strings.ToLower(got.Address), expected.Kind)
		require.Equal(t, hex.EncodeToString(common.FromHex(log.Data)), hex.EncodeToString(got.Data), expected.Kind)
		require.Equal(t, log.Topics, got.Topics, expected.Kind)
	}
}

// The read-only block source exposes the header and transactions executed by
// the replicas. Receipt, bloom, filtering and JSON-RPC code remain native.
type committedBlockSource struct {
	sdkclient.LocalClient
	block   *coretypes.ResultBlock
	results *coretypes.ResultBlockResults
}

func (s committedBlockSource) Block(_ context.Context, height *int64) (*coretypes.ResultBlock, error) {
	if height == nil || *height != s.block.Block.Height {
		return nil, fmt.Errorf("unavailable qualification block")
	}
	return s.block, nil
}
func (s committedBlockSource) BlockByHash(_ context.Context, hash tmbytes.HexBytes) (*coretypes.ResultBlock, error) {
	if !bytes.Equal(hash, s.block.BlockID.Hash) {
		return nil, fmt.Errorf("unavailable qualification block")
	}
	return s.block, nil
}
func (s committedBlockSource) BlockResults(_ context.Context, height *int64) (*coretypes.ResultBlockResults, error) {
	if height == nil || *height != s.block.Block.Height {
		return nil, fmt.Errorf("unavailable qualification block results")
	}
	return s.results, nil
}
func (s committedBlockSource) Status(context.Context) (*coretypes.ResultStatus, error) {
	return &coretypes.ResultStatus{SyncInfo: coretypes.SyncInfo{
		LatestBlockHeight: s.block.Block.Height, EarliestBlockHeight: s.block.Block.Height,
	}}, nil
}

type poolAnswer struct {
	kind          string
	input, output []byte
}

func poolCall(signature string, args ...*big.Int) []byte {
	return append(crypto.Keccak256([]byte(signature))[:4], words(args...)...)
}
func poolAmount(height int64) *big.Int {
	return new(big.Int).Add(new(big.Int).Lsh(bi(1), 200), bi(height))
}

// These local read contracts implement the node's manager/quoter ABI. Exact
// calldata and block-number checks expose routing, encoding and stale-head bugs.
func poolAnswers(height int64) ([]poolAnswer, []poolAnswer) {
	oracle, cl := new(big.Int).SetBytes(oraclePoolID[:]), new(big.Int).SetBytes(clPoolID[:])
	amount := poolAmount(height)
	manager := []poolAnswer{
		{"pool-count", poolCall("poolCount()"), words(bi(2))},
		{"pool-id-oracle", poolCall("poolIdAt(uint256)", bi(0)), words(oracle)},
		{"pool-id-cl", poolCall("poolIdAt(uint256)", bi(1)), words(cl)},
		{"pool-class-oracle", poolCall("poolClass(bytes32)", oracle), words(bi(1))},
		{"pool-class-cl", poolCall("poolClass(bytes32)", cl), words(bi(0))},
		{"pool-key-oracle", poolCall("poolKey(bytes32)", oracle), words(bi(0x1234), bi(0x2345), bi(0x800000), bi(0), bi(0))},
		{"pool-key-cl", poolCall("poolKey(bytes32)", cl), words(bi(0x1234), bi(0x2345), bi(3000), bi(60), bi(0))},
		{"pool-slot0", poolCall("getSlot0(bytes32)", cl), words(new(big.Int).Lsh(bi(1), 96), bi(0), bi(0), bi(3000))},
		{"pool-liquidity", poolCall("getLiquidity(bytes32)", cl), words(bi(987654 + height))},
		{"pool-oracle-state", poolCall("getOraclePool(bytes32)", oracle),
			words(amount, bi(200), bi(300), bi(400), bi(500), bi(600), bi(700), bi(800), bi(900), bi(123456789+height), bi(2), bi(1))},
	}
	var quotes []poolAnswer
	for direction := int64(0); direction < 2; direction++ {
		for exactIn := int64(0); exactIn < 2; exactIn++ {
			signature := "quoteExactInput((bytes32,bool)[],uint256)"
			in, out := amount, bi(42+direction)
			if exactIn == 0 {
				signature, in, out = "quoteExactOutput((bytes32,bool)[],uint256)", bi(84+direction), amount
			}
			quotes = append(quotes, poolAnswer{fmt.Sprintf("pool-quote-%d-%d", direction, exactIn),
				poolCall(signature, bi(64), amount, bi(1), oracle, bi(direction)), words(in, out, bi(1500+direction), bi(12345+direction))})
		}
	}
	return manager, quotes
}

func poolRuntime(t *testing.T, height int64, answers []poolAnswer) []byte {
	t.Helper()
	require.True(t, height > 0 && height < 256)
	code := []byte{0x43, 0x60, byte(height), 0x14, 0x61, 0, 12, 0x57, 0x5f, 0x5f, 0xfd, 0x00,
		0x5b, 0x36, 0x5f, 0x5f, 0x37, 0x36, 0x5f, 0x20}
	var jumps, offsets []int
	for _, answer := range answers {
		code = append(code, 0x80, 0x7f)
		code = append(code, crypto.Keccak256(answer.input)...)
		code = append(code, 0x14, 0x61, 0, 0, 0x57)
		jumps = append(jumps, len(code)-3)
	}
	code = append(code, 0x5f, 0x5f, 0xfd)
	for i, answer := range answers {
		require.Less(t, len(code)+len(answer.output)+32, 65536)
		binary.BigEndian.PutUint16(code[jumps[i]:], uint16(len(code)))
		// Increment on every successful call. RPC simulation must discard this
		// write even after transactions have already changed the same slot.
		code = append(code, 0x5b, 0x50, 0x5f, 0x54, 0x60, 1, 0x01, 0x5f, 0x55)
		length := uint16(len(answer.output))
		offsets = append(offsets, len(code)+4)
		code = append(code, 0x61, byte(length>>8), byte(length), 0x61, 0, 0, 0x5f, 0x39,
			0x61, byte(length>>8), byte(length), 0x5f, 0xf3)
	}
	for i, answer := range answers {
		require.Less(t, len(code)+len(answer.output), 65536)
		binary.BigEndian.PutUint16(code[offsets[i]:], uint16(len(code)))
		code = append(code, answer.output...)
	}
	return code
}

func poolProbe(target common.Address) []byte {
	// CALL permits the fixture's storage counter; the receipt records its return.
	code := []byte{0x36, 0x5f, 0x5f, 0x37, 0x5f, 0x5f, 0x36, 0x5f, 0x5f, 0x73}
	code = append(code, target.Bytes()...)
	code = append(code, 0x5a, 0xf1)
	return append(code, 0x5f, 0x52, 0x3d, 0x5f, 0x60, 0x20, 0x3e, 0x3d, 0x60, 0x20, 0x01, 0x5f, 0xa0, 0x00)
}

func poolRPCError(t *testing.T, client *gethrpc.Client, code int, reason, method string, args ...interface{}) {
	t.Helper()
	var result interface{}
	err := client.CallContext(t.Context(), &result, method, args...)
	var typed gethrpc.Error
	require.ErrorAs(t, err, &typed, method)
	require.Equal(t, code, typed.ErrorCode(), method)
	if reason != "" {
		var data gethrpc.DataError
		require.ErrorAs(t, err, &data)
		require.Equal(t, map[string]interface{}{"code": reason}, data.ErrorData())
	}
}

func checkPoolsRPC(t *testing.T, a *app.App, req *abci.RequestFinalizeBlock, response *abci.ResponseFinalizeBlock, client *gethrpc.Client) poolRPCProof {
	t.Helper()
	height := req.Header.Height
	ctx := a.NewUncachedContext(false, *req.Header)
	before := map[common.Address]common.Hash{}
	for _, address := range []common.Address{poolManager, poolQuoter, brokenPoolManager} {
		before[address] = a.EvmKeeper.GetState(ctx, address, common.Hash{})
	}
	require.Equal(t, common.BigToHash(bi(10)), before[poolManager])
	require.Equal(t, common.BigToHash(bi(4)), before[poolQuoter])
	call := func(method string, args ...interface{}) map[string]interface{} {
		var result map[string]interface{}
		require.NoError(t, client.CallContext(t.Context(), &result, method, args...), method)
		return result
	}
	oracle := map[string]interface{}{
		"id": oraclePoolID.Hex(), "class": "oracle", "currency0": common.HexToAddress("0x1234").Hex(),
		"currency1": common.HexToAddress("0x2345").Hex(), "fee": float64(0x800000), "tickSpacing": float64(0),
		"hooks": common.Address{}.Hex(), "reserves": []interface{}{poolAmount(height).String(), "200"}, "anchorWad": "600", "mode": "fallback",
	}
	cl := map[string]interface{}{
		"id": clPoolID.Hex(), "class": "cl", "currency0": oracle["currency0"], "currency1": oracle["currency1"],
		"fee": float64(3000), "tickSpacing": float64(60), "hooks": common.Address{}.Hex(), "mode": nil,
		"sqrtPriceX96": new(big.Int).Lsh(bi(1), 96).String(), "liquidity": fmt.Sprint(987654 + height),
	}
	page := call("px_getPools", map[string]interface{}{"limit": 1})
	require.Equal(t, map[string]interface{}{"pools": []interface{}{oracle}, "next": "1"}, page)
	page = call("px_getPools", map[string]interface{}{"cursor": page["next"], "limit": 1})
	require.Equal(t, map[string]interface{}{"pools": []interface{}{cl}, "next": nil}, page)
	require.Equal(t, map[string]interface{}{"pools": []interface{}{oracle, cl}, "next": nil}, call("px_getPools"))
	require.Equal(t, map[string]interface{}{"pools": []interface{}{}, "next": nil}, call("px_getPools", map[string]interface{}{"cursor": "2"}))
	detail := call("px_getPool", oraclePoolID.Hex())
	require.Equal(t, map[string]interface{}{
		"reserve0": poolAmount(height).String(), "reserve1": "200", "reference0": "300", "reference1": "400",
		"totalShares": "500", "anchorWad": "600", "kEffWad": "700", "emaPriceWad": "800", "varianceWad": "900",
		"roundTimestampMs": float64(123456789 + height), "mode": float64(2), "reason": float64(1),
	}, detail["oracle"])
	delete(detail, "oracle")
	require.Equal(t, oracle, detail)
	require.Equal(t, cl, call("px_getPool", clPoolID.Hex()))
	for direction := int64(0); direction < 2; direction++ {
		for exactIn := int64(0); exactIn < 2; exactIn++ {
			params := map[string]interface{}{"poolId": oraclePoolID.Hex(), "zeroForOne": direction == 1, "exactIn": exactIn == 1, "amount": poolAmount(height).String()}
			in, out := poolAmount(height).String(), fmt.Sprint(42+direction)
			if exactIn == 0 {
				in, out = fmt.Sprint(84+direction), poolAmount(height).String()
			}
			require.Equal(t, map[string]interface{}{"amountIn": in, "amountOut": out,
				"feePips": float64(1500 + direction), "marginalAfterWad": fmt.Sprint(12345 + direction)}, call("px_quotePool", params))
		}
	}
	poolRPCError(t, client, -32001, "pool_read_unavailable", "px_getPool", common.HexToHash("0x99").Hex())
	for _, params := range []map[string]interface{}{{"limit": 0}, {"limit": 101}, {"cursor": "01"}, {"cursor": "-1"}, {"cursor": "3"}} {
		poolRPCError(t, client, -32602, "", "px_getPools", params)
	}
	poolRPCError(t, client, -32602, "", "px_getPool", "0x01")
	quote := map[string]interface{}{"poolId": oraclePoolID.Hex(), "zeroForOne": true, "exactIn": true, "amount": "100"}
	for _, amount := range []interface{}{"0", "-1", "01", "0x10", new(big.Int).Lsh(bi(1), 256).String(), 100} {
		quote["amount"] = amount
		poolRPCError(t, client, -32602, "", "px_quotePool", quote)
	}
	quote["amount"] = poolAmount(height).String()
	for _, field := range []string{"poolId", "zeroForOne", "exactIn"} {
		value := quote[field]
		delete(quote, field)
		poolRPCError(t, client, -32602, "", "px_quotePool", quote)
		quote[field] = value
	}
	quote["poolId"] = common.HexToHash("0x99").Hex()
	poolRPCError(t, client, -32001, "pool_read_unavailable", "px_quotePool", quote)
	quote["poolId"] = oraclePoolID.Hex()
	absent, closeAbsent := readRPC(t, a, req, response, evmrpcconfig.PoolsConfig{})
	defer closeAbsent()
	poolRPCError(t, absent, -32001, "pools_manager_not_configured", "px_getPools")
	poolRPCError(t, absent, -32001, "pools_manager_not_configured", "px_getPool", oraclePoolID.Hex())
	poolRPCError(t, absent, -32001, "pools_quoter_not_configured", "px_quotePool", quote)
	broken, closeBroken := readRPC(t, a, req, response, evmrpcconfig.PoolsConfig{Manager: brokenPoolManager.Hex(), Quoter: brokenPoolManager.Hex()})
	defer closeBroken()
	poolRPCError(t, broken, -32001, "pool_read_unavailable", "px_getPools")
	poolRPCError(t, broken, -32001, "pool_read_unavailable", "px_getPool", oraclePoolID.Hex())
	poolRPCError(t, broken, -32001, "pool_read_unavailable", "px_quotePool", quote)
	for address, state := range before {
		require.Equal(t, state, a.EvmKeeper.GetState(ctx, address, common.Hash{}), "RPC must discard simulation writes")
	}
	return poolRPCProof{Height: height, Checks: []string{"paging", "oracle-detail", "cl-detail", "quotes", "invalid-params",
		"unknown-pool", "unconfigured", "malformed-response", "read-only"}}
}

func readRPC(t *testing.T, a *app.App, req *abci.RequestFinalizeBlock, response *abci.ResponseFinalizeBlock, pools evmrpcconfig.PoolsConfig) (*gethrpc.Client, func()) {
	t.Helper()
	header, err := tmtypes.HeaderFromProto(req.Header)
	require.NoError(t, err)
	encoded := make(tmtypes.Txs, len(req.Txs))
	for i, raw := range req.Txs {
		encoded[i] = raw
	}
	source := committedBlockSource{
		block: &coretypes.ResultBlock{
			BlockID: tmtypes.BlockID{Hash: req.Hash},
			Block:   &tmtypes.Block{Header: header, Data: tmtypes.Data{Txs: encoded}, LastCommit: &tmtypes.Commit{Height: header.Height - 1}},
		},
		results: &coretypes.ResultBlockResults{Height: header.Height, TxsResults: response.TxResults,
			FinalizeBlockEvents: response.Events, ValidatorUpdates: response.ValidatorUpdates, ConsensusParamUpdates: response.ConsensusParamUpdates},
	}
	provider := func(height int64) sdk.Context { return a.RPCContextProvider(height).WithBlockTime(header.Time) }
	configuration := evmrpcconfig.DefaultConfig
	configuration.Pools = pools
	configuration.HTTPAddress, configuration.HTTPPort = "127.0.0.1", 0
	configuration.TraceBakeEnabled, configuration.IPRateLimitRPS = false, 0
	configuration.FilterTimeout = time.Minute
	service, err := evmrpc.NewEVMHTTPServer(configuration, source, &a.EvmKeeper, a.BeginBlockKeepers,
		a.BaseApp, a.TracerAnteHandler, provider, func(int64) sdkclient.TxConfig { return a.GetTxConfig() }, "", nil)
	require.NoError(t, err)
	server := service.(*evmrpc.HTTPServer)
	require.NoError(t, server.Start())
	transport := &http.Transport{Proxy: nil}
	client, err := gethrpc.DialHTTPWithClient("http://"+server.ListenAddr()+"/", &http.Client{Transport: transport, Timeout: 30 * time.Second})
	require.NoError(t, err)
	return client, func() { client.Close(); transport.CloseIdleConnections(); server.Stop() }
}

func checkAggregateRPC(t *testing.T, a *app.App, req *abci.RequestFinalizeBlock, response *abci.ResponseFinalizeBlock, precedingLogs int) poolRPCProof {
	t.Helper()
	header := req.Header
	ctx := a.NewUncachedContext(false, *header)
	live := a.PricefeedKeeper.IsV2Live(ctx)
	hash := evmkeeper.SyntheticReceiptHash(evmkeeper.SyntheticReceiptPricefeedAggregate, header.Height)
	if live {
		require.Eventually(t, func() bool { _, err := a.EvmKeeper.GetReceipt(ctx, hash); return err == nil }, 5*time.Second, time.Millisecond)
	}
	client, closeRPC := readRPC(t, a, req, response, evmrpcconfig.PoolsConfig{Manager: poolManager.Hex(), Quoter: poolQuoter.Hex()})
	defer closeRPC()
	want := map[string]interface{}{
		"marketId": float64(0), "indexPrice": "10001", "markPrice": "10001",
		"timestampMs": float64(header.Time.UnixMilli() - 3), "height": float64(header.Height),
		"sources": float64(4), "fresh": true, "ageMs": float64(3),
		"newestSourceMs": float64(0), "reportingPowerBps": float64(0), "dispersionBps": float64(0), "roundSeq": float64(0),
	}
	if live {
		want["newestSourceMs"], want["reportingPowerBps"] = float64(header.Time.UnixMilli()), float64(10000)
		want["dispersionBps"], want["roundSeq"] = float64(1), float64(1)
	}
	var round map[string]interface{}
	require.NoError(t, client.CallContext(t.Context(), &round, "px_getOracleRound", 0))
	require.Equal(t, want, round)
	var rounds []map[string]interface{}
	require.NoError(t, client.CallContext(t.Context(), &rounds, "px_getOracleRounds", []uint64{0, 1, 0}))
	require.Len(t, rounds, 3)
	require.Equal(t, want, rounds[0])
	require.Equal(t, want, rounds[2])
	require.Equal(t, float64(1), rounds[1]["marketId"])
	require.Equal(t, "10001", rounds[1]["indexPrice"])
	require.NoError(t, client.CallContext(t.Context(), &rounds, "px_getOracleRounds", []uint64{}))
	require.NotNil(t, rounds)
	require.Empty(t, rounds)
	require.NoError(t, client.CallContext(t.Context(), &rounds, "px_getOracleRounds", make([]uint64, 64)))
	require.Len(t, rounds, 64)
	for _, ids := range [][]uint64{{21}, make([]uint64, 65)} {
		err := client.CallContext(t.Context(), &rounds, "px_getOracleRounds", ids)
		var typed gethrpc.Error
		require.ErrorAs(t, err, &typed)
		require.Equal(t, -32602, typed.ErrorCode())
	}
	topic := crypto.Keccak256Hash([]byte("PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"))
	for _, query := range []map[string]interface{}{
		{"blockHash": common.BytesToHash(req.Hash), "address": feed, "topics": []common.Hash{topic}},
		{"fromBlock": fmt.Sprintf("0x%x", header.Height), "toBlock": fmt.Sprintf("0x%x", header.Height), "address": feed, "topics": []common.Hash{topic}},
	} {
		var logs []ethtypes.Log
		require.NoError(t, client.CallContext(t.Context(), &logs, "eth_getLogs", query))
		if !live {
			require.Empty(t, logs)
			continue
		}
		require.Len(t, logs, 5)
		for i, market := range []int64{0, 1, 18, 19, 20} {
			log := logs[i]
			require.Equal(t, feed, log.Address)
			require.Equal(t, []common.Hash{topic, common.BigToHash(bi(market))}, log.Topics)
			require.Equal(t, hash, log.TxHash)
			require.Equal(t, uint(len(req.Txs)+3), log.TxIndex)
			require.Equal(t, uint(precedingLogs+i), log.Index)
			require.Equal(t, common.BytesToHash(req.Hash), log.BlockHash)
			require.Equal(t, uint64(header.Height), log.BlockNumber)
			require.False(t, log.Removed)
			require.Equal(t, words(bi(10001), bi(10001), u(uint64(header.Time.UnixMilli())-3), bi(4), bi(1), bi(1)), log.Data)
		}
	}
	return checkPoolsRPC(t, a, req, response, client)
}

func (n *network) block(at time.Time, txs [][]byte, cases []testCase, setup func(*app.App, sdk.Context), inspect func(*app.App, sdk.Context)) blockEvidence {
	t := n.t
	n.sequence.setup = setup
	report, err := app.ApplyCheckHomeWithOptions(t.Context(), n.home, txs, at, n.sequence, app.ApplyCheckOptions{StandInReceiptKey: true})
	require.NoError(t, err)
	writeJSON(t, filepath.Join(filepath.Dir(*configPath), "applycheck-"+strings.ReplaceAll(t.Name(), "/", "-")+"-"+fmt.Sprint(report.Height)+".json"), report)
	out := blockEvidence{Cases: cases, Applycheck: report}
	require.Len(t, report.Forms, 3)
	require.True(t, report.Comparison.Equal, "%+v", report.Comparison)
	for i, form := range report.Forms {
		require.Equal(t, []string{"sequencer", "follower_fast", "follower_ordinary"}[i], form.Name)
		require.Empty(t, form.Error)
		require.Empty(t, form.Panic)
		require.NotEmpty(t, form.AppHash)
		if i == 1 {
			require.Equal(t, "loaded", form.EngineLibrary)
		}
		require.Len(t, form.Results, len(cases))
		for j, result := range form.Results {
			expectedCode := uint32(0)
			if cases[j].Status != nil && *cases[j].Status == 0 {
				expectedCode = sdkerrors.ErrEVMVMError.ABCICode()
			}
			require.Equal(t, expectedCode, result.Code, "%s: %+v", cases[j].Kind, result)
			require.Empty(t, result.ReceiptError)
			if cases[j].Status != nil {
				require.NotNil(t, result.Status)
				require.Equal(t, *cases[j].Status, *result.Status, cases[j].Kind)
			}
			if cases[j].Probe != nil {
				require.Len(t, result.Logs, 1)
				require.Equal(t, common.FromHex(*cases[j].Probe), result.Logs[0].Data, cases[j].Kind)
			}
			if cases[j].Refusal != "" {
				require.Len(t, result.Logs, 1)
				data := result.Logs[0].Data
				require.GreaterOrEqual(t, len(data), 36)
				require.Zero(t, new(big.Int).SetBytes(data[:32]).Sign())
				reason, err := abi.UnpackRevert(data[32:])
				require.NoError(t, err)
				require.True(t, strings.HasPrefix(reason, cases[j].Refusal), reason)
			}
			if cases[j].expected != nil {
				compareReceipt(t, cases[j].expected, result)
			}
		}
	}
	followerHome := t.TempDir()
	require.NoError(t, os.CopyFS(followerHome, os.DirFS(n.home)))
	leader, follower := n.open(n.home), n.open(followerHome)
	defer func() {
		require.NoError(t, leader.Close())
		require.NoError(t, follower.Close())
		require.NoError(t, os.RemoveAll(followerHome))
	}()
	height := leader.LastBlockHeight() + 1
	require.NoError(t, n.sequence.PrepareApplyCheckState(leader, height))
	require.NoError(t, n.sequence.PrepareApplyCheckState(follower, height))
	request := ordinary(leader, at, txs)
	require.NoError(t, n.sequence.BuildBlock(leader, request, n.home, viper.New()))
	hashBlock(request)
	lc, closeLeader := serveReplica(t, &Replica{App: leader, Sequence: &n.sequence})
	defer closeLeader()
	fc, closeFollower := serveReplica(t, &Replica{App: follower})
	defer closeFollower()
	var lr, fr abci.ResponseFinalizeBlock
	require.NoError(t, lc.CallContext(t.Context(), &lr, "replica_apply", request))
	require.NoError(t, fc.CallContext(t.Context(), &fr, "replica_apply", request))
	require.Equal(t, lr.TxResults, fr.TxResults)
	require.Equal(t, lr.AppHash, fr.AppHash)
	require.Equal(t, report.Forms[0].AppHash, hex.EncodeToString(lr.AppHash))
	leaderCtx := leader.NewUncachedContext(false, *request.Header)
	followerCtx := follower.NewUncachedContext(false, *request.Header)
	if inspect != nil {
		inspect(leader, leaderCtx)
		inspect(follower, followerCtx)
	}
	for _, kind := range evmkeeper.SyntheticReceiptKinds {
		hash := evmkeeper.SyntheticReceiptHash(kind, height)
		index := uint64(evmkeeper.SyntheticReceiptProvisionalIndex(kind))
		l, le := leader.EvmKeeper.GetTransientReceipt(leaderCtx, hash, index)
		f, fe := follower.EvmKeeper.GetTransientReceipt(followerCtx, hash, index)
		require.Equal(t, le == nil, fe == nil)
		if le == nil {
			require.Equal(t, l, f)
		}
	}
	_, err = leader.Commit(t.Context())
	require.NoError(t, err)
	_, err = follower.Commit(t.Context())
	require.NoError(t, err)
	require.Equal(t, leader.LastCommitID(), follower.LastCommitID())
	if n.checkLogs {
		precedingLogs := 0
		for _, result := range report.Forms[0].Results {
			precedingLogs += len(result.Logs)
		}
		out.PoolRPC = map[string]poolRPCProof{
			"leader":   checkAggregateRPC(t, leader, request, &lr, precedingLogs),
			"follower": checkAggregateRPC(t, follower, request, &fr, precedingLogs),
		}
	}
	out.Localnet = map[string]interface{}{"equal": true, "leader_hash": hex.EncodeToString(lr.AppHash), "follower_hash": hex.EncodeToString(fr.AppHash)}
	n.at = at
	return out
}

func probe(target common.Address, delegate bool) []byte {
	// Copy calldata, call the target, and log success || exact return bytes.
	code := []byte{0x36, 0x5f, 0x5f, 0x37, 0x5f, 0x5f, 0x36, 0x5f, 0x73}
	code = append(code, target.Bytes()...)
	code = append(code, 0x5a)
	if delegate {
		code = append(code, 0xf4)
	} else {
		code = append(code, 0xfa)
	}
	return append(code, 0x5f, 0x52, 0x3d, 0x5f, 0x60, 0x20, 0x3e, 0x3d, 0x60, 0x20, 0x01, 0x5f, 0xa0, 0x00)
}
func packedProbe(success bool, data []byte) string {
	bit := int64(0)
	if success {
		bit = 1
	}
	return hex.EncodeToString(append(words(bi(bit)), data...))
}
func (n *network) pad(height int64) {
	a := n.open(n.home)
	for a.LastBlockHeight() < height {
		n.at = n.at.Add(time.Millisecond)
		req := ordinary(a, n.at, nil)
		// Empty warm-up blocks have no sequence batch; production admission is
		// exercised by every nonempty qualification block below.
		require.NoError(n.t, n.sequence.PrepareApplyCheckState(a, req.Header.Height))
		require.NoError(n.t, n.sequence.BuildBlock(a, req, n.home, viper.New()))
		hashBlock(req)
		_, err := n.sequence.Execute(n.t.Context(), a, req)
		require.NoError(n.t, err)
		_, err = a.Commit(n.t.Context())
		require.NoError(n.t, err)
	}
	require.NoError(n.t, a.Close())
}

func submit(n *network, a *app.App, at time.Time) ([][]byte, []testCase) {
	var txs [][]byte
	var cases []testCase
	for i, signer := range n.feeders {
		var observations []feedtypes.Observation
		for _, id := range []uint64{1, 0, 20, 18, 19} {
			price := int64(10001)
			if i == 0 {
				price = 10000
			}
			if i == 3 {
				price = 10002
			}
			observations = append(observations, feedtypes.Observation{MarketId: id, Sequence: 2, IndexPrice: fmt.Sprint(price), MarkPrice: fmt.Sprint(price), SourceTimestampMs: uint64(at.UnixMilli()) - uint64(3-i)})
		}
		account := a.AccountKeeper.GetAccount(a.GetCheckCtx(), signer.AccountAddress)
		require.NotNil(n.t, account)
		tx, err := app.GenTx(a.GetTxConfig(), []sdk.Msg{&feedtypes.MsgSubmitPrices{Feeder: signer.AccountAddress.String(), Observations: observations}},
			sdk.NewCoins(), 1000000, "pax-test", []uint64{account.GetAccountNumber()}, []uint64{account.GetSequence()}, signer.PrivateKey)
		require.NoError(n.t, err)
		raw, err := a.GetTxConfig().TxEncoder()(tx)
		require.NoError(n.t, err)
		txs = append(txs, raw)
		cases = append(cases, testCase{Kind: fmt.Sprintf("price-lane-%d", i)})
	}
	return txs, cases
}

func orderedRoundBatch(round []byte) []byte {
	// Market 2 is enabled but unreported. Alternation detects sorting,
	// reversal and deduplication even when reported markets share prices.
	batch := words(bi(32), bi(4))
	for _, value := range [][]byte{make([]byte, 320), round, make([]byte, 320), round} {
		batch = append(batch, value...)
	}
	return batch
}

func TestOrderedRoundBatch(t *testing.T) {
	round := words(bi(10001), bi(10001), bi(1800000000000), bi(1800000000003), bi(4), bi(4), bi(10000), bi(1), bi(1), bi(1))
	want := orderedRoundBatch(round)
	require.Len(t, want, 64+4*320)
	require.Equal(t, words(bi(32), bi(4)), want[:64])
	for i, value := range [][]byte{make([]byte, 320), round, make([]byte, 320), round} {
		require.Equal(t, value, want[64+i*320:64+(i+1)*320])
	}
	for name, records := range map[string][][]byte{
		"reversed":     {round, make([]byte, 320), round, make([]byte, 320)},
		"sorted":       {round, round, make([]byte, 320), make([]byte, 320)},
		"deduplicated": {make([]byte, 320), round},
	} {
		mutated := words(bi(32), bi(int64(len(records))))
		for _, record := range records {
			mutated = append(mutated, record...)
		}
		require.NotEqual(t, want, mutated, name)
	}
}

func runStage2(t *testing.T, cfg configuration, ev *evidence) {
	const plan int64 = 4
	ev.PlanHeight = plan
	target := plan
	if ev.Phase == "before" {
		target--
	}
	if ev.Phase == "after" {
		target++
	}
	n := bootstrap(t, plan, ev.FirstInBlock, false)
	n.checkLogs = ev.Scenario == "aggregate_log"
	n.pad(target - 1)
	a := n.open(n.home)
	at := time.Unix(1800000000, 0).UTC().Add(time.Duration(target) * time.Second)
	txs, cases := submit(n, a, at)
	live := target >= plan
	refreshed := live && ev.FirstInBlock
	fABI, err := abi.JSON(strings.NewReader(feedabi.JSONV2))
	require.NoError(t, err)
	var setupCodes = map[common.Address][]byte{probeAddress: probe(feed, false)}
	add := func(kind string, data, want []byte, success bool, refusal string, address common.Address) {
		raw := n.sign(a, &address, bi(0), data, 1000000)
		txs = append(txs, raw)
		c := testCase{Kind: kind, Status: status(1), Refusal: refusal}
		if refusal == "" {
			expected := packedProbe(success, want)
			c.Probe = &expected
		}
		cases = append(cases, c)
	}
	if ev.Scenario == "pmmmath" {
		setupCodes[probeAddress] = probe(mathAddress, false)
		setupCodes[common.HexToAddress("0x20002")] = probe(mathAddress, true)
		mathCases(t, cfg, live, func(kind string, input, want []byte, success bool, refusal string) {
			add(kind, input, want, success, refusal, probeAddress)
		})
		p, err := pmmmath.NewPrecompile()
		require.NoError(t, err)
		data, err := p.GetABI().Pack("solveTarget", bi(100), bi(0), bi(1), bi(0))
		require.NoError(t, err)
		refusal := ""
		if live {
			refusal = "LXP_PMMMATH_DELEGATECALL"
		}
		add("delegatecall-refused", data, nil, !live, refusal, common.HexToAddress("0x20002"))
	} else {
		oldTime := uint64(time.Unix(1800000000-1, 0).UnixMilli())
		price, stamp, height := int64(10000), oldTime, int64(target-1)
		newest, power, dispersion, seq := uint64(0), uint64(0), uint64(0), uint64(0)
		if refreshed {
			price, stamp, height = 10001, uint64(at.UnixMilli())-3, target
			newest, power, dispersion, seq = uint64(at.UnixMilli()), 10000, 1, 1
		} else if target > plan {
			newest, power = oldTime, 10000
		}
		round := words(bi(price), bi(price), u(stamp), u(newest), bi(height), bi(4), u(power), u(dispersion), u(seq), bi(1))
		legacy := words(bi(price), bi(price), u(stamp), bi(height), bi(4), bi(1))
		data, err := fABI.Pack("getPrice", bi(0))
		require.NoError(t, err)
		add("v1-compatible-and-first-read", data, legacy, true, "", probeAddress)
		data, err = fABI.Pack("getRound", bi(0))
		require.NoError(t, err)
		refusal := ""
		if !live {
			refusal = "no method with id:"
		}
		add("round-all-fields", data, round, true, refusal, probeAddress)
		ids := []*big.Int{bi(2), bi(0), bi(2), bi(0)}
		data, err = fABI.Pack("getRounds", ids)
		require.NoError(t, err)
		batch := orderedRoundBatch(round)
		add("rounds-order-and-duplicates", data, batch, true, refusal, probeAddress)
		ids = make([]*big.Int, 64)
		for i := range ids {
			ids[i] = bi(0)
		}
		data, err = fABI.Pack("getRounds", ids)
		require.NoError(t, err)
		batch = append(words(bi(32), bi(64)), bytes.Repeat(round, 64)...)
		add("rounds-64", data, batch, true, refusal, probeAddress)
		data, err = fABI.Pack("getRounds", []*big.Int{})
		require.NoError(t, err)
		add("rounds-empty", data, words(bi(32), bi(0)), true, refusal, probeAddress)
		data, err = fABI.Pack("getRounds", append(ids, bi(0)))
		require.NoError(t, err)
		batchRefusal := refusal
		if live {
			batchRefusal = "LXP_PRICEFEED_BATCH_TOO_LARGE"
		}
		add("rounds-65-refused", data, nil, false, batchRefusal, probeAddress)
		data, err = fABI.Pack("getRound", new(big.Int).Lsh(bi(1), 64))
		require.NoError(t, err)
		marketRefusal := refusal
		if live {
			marketRefusal = "LXP_PRICEFEED_UNKNOWN_MARKET"
		}
		add("unknown-market-refused", data, nil, false, marketRefusal, probeAddress)
		data, err = fABI.Pack("getRound", bi(21))
		require.NoError(t, err)
		add("unlisted-market-refused", data, nil, false, marketRefusal, probeAddress)
		data, err = fABI.Pack("getRounds", []*big.Int{bi(0), bi(21)})
		require.NoError(t, err)
		add("unlisted-batch-refused", data, nil, false, marketRefusal, probeAddress)
		data, err = fABI.Pack("getPrices", []*big.Int{bi(18), bi(19), bi(20)})
		require.NoError(t, err)
		add("stable-market-append", data, append(words(bi(32), bi(3)), bytes.Repeat(legacy, 3)...), true, "", probeAddress)
		if live {
			data, err = fABI.Pack("getRound", bi(2))
			require.NoError(t, err)
			add("unreported-round-not-fresh", data, make([]byte, 320), true, "", probeAddress)
		}
	}
	if n.checkLogs {
		manager, quotes := poolAnswers(target)
		setupCodes[poolManager] = poolRuntime(t, target, manager)
		setupCodes[poolQuoter] = poolRuntime(t, target, quotes)
		var broken []poolAnswer
		for _, answer := range append(append([]poolAnswer(nil), manager...), quotes...) {
			broken = append(broken, poolAnswer{answer.kind, answer.input, []byte{1}})
		}
		setupCodes[brokenPoolManager] = poolRuntime(t, target, broken)
		for i, fixture := range []struct {
			address common.Address
			answers []poolAnswer
		}{{poolManager, manager}, {poolQuoter, quotes}} {
			address := common.BigToAddress(bi(int64(0x20003 + i)))
			setupCodes[address] = poolProbe(fixture.address)
			for _, answer := range fixture.answers {
				add(answer.kind, answer.input, answer.output, true, "", address)
			}
		}
	}
	require.NoError(t, a.Close())
	setup := func(a *app.App, ctx sdk.Context) {
		addresses := make([]common.Address, 0, len(setupCodes))
		for addr := range setupCodes {
			addresses = append(addresses, addr)
		}
		// Code installation allocates SDK accounts, so all forms must use
		// the same address order and therefore the same account numbers.
		sort.Slice(addresses, func(i, j int) bool { return bytes.Compare(addresses[i][:], addresses[j][:]) < 0 })
		for _, addr := range addresses {
			a.EvmKeeper.SetCode(ctx, addr, setupCodes[addr])
		}
	}
	inspect := func(a *app.App, ctx sdk.Context) {
		k := a.PricefeedKeeper
		require.Equal(t, live, k.IsV2Live(ctx))
		require.Equal(t, live && ev.FirstInBlock, k.IsOpenAggregationLive(ctx))
		for _, id := range []uint64{0, 1, 18, 19, 20} {
			p, err := k.GetPrice(ctx, id)
			require.NoError(t, err)
			require.Equal(t, "10001", p.Index.String())
			require.Equal(t, uint64(at.UnixMilli())-3, p.TimestampMs)
			require.Equal(t, uint32(4), p.Sources)
			ext, found := k.GetAggregateExt(ctx, id)
			require.Equal(t, live, found)
			if live {
				require.Equal(t, feedtypes.AggregateExt{NewestSourceMs: uint64(at.UnixMilli()), ReportingPowerBps: 10000, DispersionBps: 1, RoundSeq: 1}, ext)
			}
			store := ctx.KVStore(a.GetKey(feedtypes.StoreKey))
			before := bytes.Clone(store.Get(feedtypes.AggregateKey(id)))
			beforeExt := bytes.Clone(store.Get(feedtypes.AggregateExtKey(id)))
			k.Aggregate(ctx)
			require.Equal(t, before, store.Get(feedtypes.AggregateKey(id)), "aggregation without a new observation")
			require.Equal(t, beforeExt, store.Get(feedtypes.AggregateExtKey(id)))
		}
		if ev.Scenario == "aggregate_log" {
			hash := evmkeeper.SyntheticReceiptHash(evmkeeper.SyntheticReceiptPricefeedAggregate, target)
			receipt, err := a.EvmKeeper.GetTransientReceipt(ctx, hash, uint64(math.MaxUint32-4))
			if !live {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
				require.Len(t, receipt.Logs, 5)
				for i, id := range []int64{0, 1, 18, 19, 20} {
					log := receipt.Logs[i]
					require.Equal(t, feed.Hex(), log.Address)
					require.Len(t, log.Topics, 2)
					require.Equal(t, crypto.Keccak256Hash([]byte("PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)")).Hex(), log.Topics[0])
					require.Equal(t, common.BigToHash(bi(id)).Hex(), log.Topics[1])
					require.Equal(t, words(bi(10001), bi(10001), u(uint64(at.UnixMilli())-3), bi(4), bi(1), bi(1)), log.Data)
				}
			}
			for i, tag := range []string{"perps-endblock", "spot-endblock", "v6120-activation"} {
				kind := evmkeeper.SyntheticReceiptKind(i + 1)
				require.Equal(t, uint32(math.MaxUint32-2+uint64(i)), evmkeeper.SyntheticReceiptProvisionalIndex(kind))
				require.Equal(t, crypto.Keccak256Hash(append([]byte(tag), u(uint64(target)).FillBytes(make([]byte, 8))...)), evmkeeper.SyntheticReceiptHash(kind, target))
			}
		}
		require.Empty(t, a.EvmKeeper.GetCode(ctx, mathAddress))
		require.Zero(t, a.EvmKeeper.GetNonce(ctx, mathAddress))
		require.Zero(t, a.EvmKeeper.GetBalance(ctx, mathAddress[:]).Sign())
	}
	ev.Blocks = append(ev.Blocks, n.block(at, txs, cases, setup, inspect))
}

const stateFields = `reserveBase reserveQuote refBase refQuote totalShares anchorWad lastPriceWad pendingPriceWad emaPriceWad lastBaseTimestampMs lastQuoteTimestampMs lastReanchorMs emaUpdatedMs sigma2Wad kEffWad toxicQStartWad toxicWindowStartMs blockNumberUsed blockValueUsed windowId windowValueUsed mode confirmCount okCount`
const roundFields = `indexPrice markPrice timestampMs newestSourceMs sources reportingPowerBps dispersionBps roundSeq fresh ok`

func vectorWords(t *testing.T, obj map[string]interface{}, fields string) []byte {
	var out []byte
	for _, field := range strings.Fields(fields) {
		value := new(big.Int)
		switch x := obj[field].(type) {
		case string:
			base := 10
			if strings.HasPrefix(x, "0x") {
				base = 16
				x = x[2:]
			}
			_, ok := value.SetString(x, base)
			require.True(t, ok)
		case bool:
			if x {
				value.SetInt64(1)
			}
		default:
			t.Fatalf("missing vector field %s", field)
		}
		if value.Sign() < 0 {
			value.Add(value, new(big.Int).Lsh(bi(1), 256))
		}
		require.LessOrEqual(t, value.BitLen(), 256)
		out = append(out, common.LeftPadBytes(value.Bytes(), 32)...)
	}
	return out
}
func swapInput(t *testing.T, in map[string]interface{}) []byte {
	config := in["config"].(map[string]interface{})
	params := config["params"].(map[string]interface{})
	out := vectorWords(t, config, "baseIsCurrency0 baseMarket quoteMarket baseDecimals quoteDecimals curve")
	for _, group := range []struct{ name, fields string }{
		{"curve", "kWad a0Ms tauMemMs toxicWindowMs toxicThetaWad gammaWad targetBaseShareWad qSoftWad qMaxWad"},
		{"fee", "betaPips feeFloorPips feeMaxPips feeFallbackFloorPips feeFallbackMaxPips zWad leadMs sigmaFloorWad sigmaCapWad alphaWad cStaticPips"},
		{"guard", "dMarkWad dEmaWad tauEmaMs bandWad bandFallbackWad aFreshMs aStaleMs jMaxWad nConf nOk minSources cDispersionMaxPips priceMinWad priceMaxWad"},
		{"cap", "capTradeWad capBlockWad capWindowWad capWindowSeconds"},
	} {
		out = append(out, vectorWords(t, params[group.name].(map[string]interface{}), group.fields)...)
	}
	out = append(out, vectorWords(t, in["state"].(map[string]interface{}), stateFields)...)
	out = append(out, vectorWords(t, in["baseRound"].(map[string]interface{}), roundFields)...)
	out = append(out, vectorWords(t, in["quoteRound"].(map[string]interface{}), roundFields)...)
	return append(out, vectorWords(t, in, "baseIn exactIn amount priceLimitWad protocolShareBps nowMs blockNumber blockTimestamp")...)
}
func dynamicBytes(payload []byte) []byte {
	out := append(words(bi(32), bi(int64(len(payload)))), payload...)
	return append(out, make([]byte, (32-len(payload)%32)%32)...)
}
func mathCases(t *testing.T, cfg configuration, live bool, add func(string, []byte, []byte, bool, string)) {
	p, err := pmmmath.NewPrecompile()
	require.NoError(t, err)
	for _, spec := range []struct{ name, signature, args, result string }{
		{"pmm-integrate", "integrate(uint256,uint256,uint256,uint256,uint256)", "v0 v1 v2 piWad kWad", "amount"},
		{"pmm-solve-trade", "solveTrade(uint256,uint256,uint256,uint256,uint256)", "v0 v1 delta piWad kWad", "v2"},
		{"pmm-solve-target", "solveTarget(uint256,uint256,uint256,uint256)", "v surplus piWad kWad", "v0"},
		{"oracle-swap", "quoteSwap(bytes)", "", ""},
	} {
		var corpus struct {
			Schema, Kind, Count string
			Cases               []struct {
				ID      string
				In, Out map[string]interface{}
			}
		}
		readJSON(t, filepath.Join(cfg.Root, "precompiles/pmmmath/testdata", spec.name+".json"), &corpus)
		require.Equal(t, "evoswap-pools-vectors/1", corpus.Schema)
		require.Equal(t, spec.name, corpus.Kind)
		require.Equal(t, fmt.Sprint(len(corpus.Cases)), corpus.Count)
		require.NotEmpty(t, corpus.Cases)
		seen := map[string]bool{}
		for i, c := range corpus.Cases {
			args := []byte{}
			if spec.args != "" {
				args = vectorWords(t, c.In, spec.args)
			} else {
				args = dynamicBytes(swapInput(t, c.In))
			}
			input := append(bytes.Clone(crypto.Keccak256([]byte(spec.signature))[:4]), args...)
			require.Equal(t, uint64(2000+16*len(input)), p.RequiredGas(input))
			want := []byte{}
			refusal := ""
			if name, ok := c.Out["revert"]; ok {
				refusal = "LXP_PMMMATH_" + name.(string)
			} else if spec.name == "oracle-swap" {
				body := vectorWords(t, c.Out, "amountIn amountOut feeAmount protocolFee feePips oraclePriceWad anchorWad marginalAfterWad modeBefore modeAfter reason")
				body = append(body, vectorWords(t, c.Out["state"].(map[string]interface{}), stateFields)...)
				want = dynamicBytes(body)
			} else {
				want = vectorWords(t, c.Out, spec.result)
			}
			if live {
				got, err := p.Run(nil, common.Address{}, mathAddress, input, bi(0), true, false, nil)
				if refusal != "" {
					require.Error(t, err)
					reason, e := abi.UnpackRevert(got)
					require.NoError(t, e)
					require.Equal(t, refusal, reason)
				} else {
					require.NoError(t, err)
					if spec.name == "pmm-integrate" {
						if c.In["roundUp"].(bool) {
							require.Equal(t, want, got[32:])
						} else {
							require.Equal(t, want, got[:32])
						}
						want = got
					} else {
						require.Equal(t, want, got)
					}
				}
			}
			signature := refusal
			if x, ok := c.In["kWad"]; ok {
				signature += fmt.Sprint(x)
			}
			if !seen[signature] || i%127 == 0 || i == len(corpus.Cases)-1 {
				seen[signature] = true
				if !live {
					add(spec.name+"/"+c.ID, input, nil, true, "")
				} else {
					add(spec.name+"/"+c.ID, input, want, refusal == "", refusal)
				}
			}
		}
	}
	for _, input := range [][]byte{{}, {0xde, 0xad, 0xbe, 0xef}, {0x22}} {
		refusal := ""
		if live {
			refusal = "LXP_PMMMATH_"
			if len(input) == 4 {
				refusal += "UNKNOWN_METHOD"
			} else {
				refusal += "INVALID_INPUT"
			}
		}
		add("malformed-maths-call", input, nil, !live, refusal)
	}
}

func runHandoff(t *testing.T, cfg configuration, ev *evidence) {
	var txs handoff
	var code bytecodes
	var expected expectations
	readJSON(t, filepath.Join(cfg.Fixtures, "transactions.json"), &txs)
	readJSON(t, filepath.Join(cfg.Fixtures, "bytecode.json"), &code)
	readJSON(t, filepath.Join(cfg.Fixtures, "expected.json"), &expected)
	plan := int64(65)
	if ev.Phase == "before" {
		plan = 10000
	}
	if ev.Phase == "after" {
		plan = 2
	}
	ev.PlanHeight = plan
	n := bootstrap(t, plan, false, true)
	if ev.Phase == "after" {
		n.pad(plan)
	}
	at := time.Unix(1800000000, 0).UTC()
	var pending []operation
	var paxTemplate []byte
	index := 0
	for _, op := range txs.Operations {
		if op.Op == "rpc" {
			if op.Method == "evm_setNextBlockTimestamp" {
				var stamp int64
				require.NoError(t, json.Unmarshal(op.Params[0], &stamp))
				at = time.Unix(stamp, 0).UTC()
			} else if op.Method == "anvil_setCode" {
				pending = append(pending, op)
			} else if op.Method == "evm_mine" {
				at = at.Add(time.Nanosecond)
			}
			continue
		}
		a := n.open(n.home)
		data := common.FromHex(op.Tx["data"])
		if ref := op.Tx["dataRef"]; ref != "" {
			data = common.FromHex(code.Blobs[ref])
		}
		var to *common.Address
		if value := op.Tx["to"]; value != "" {
			address := common.HexToAddress(value)
			to = &address
		}
		setupOps := append([]operation(nil), pending...)
		pending = nil
		feedData := []byte(nil)
		if to != nil && *to == feed && bytes.HasPrefix(data, common.FromHex("0x6c5c51c8")) {
			feedData = bytes.Clone(data)
			address := n.payer
			to = &address
			data = nil
		}
		if to != nil && *to == pax && bytes.HasPrefix(data, common.FromHex("0x40c10f19")) {
			address := n.payer
			to = &address
			data = nil
		}
		if op.Kind == "pax-pointer-input" {
			paxTemplate = bytes.Clone(data)
		}
		value, ok := new(big.Int).SetString(op.Tx["value"][2:], 16)
		require.True(t, ok)
		require.Equal(t, uint64(index), n.nonce)
		gas, ok := new(big.Int).SetString(op.Tx["gas"][2:], 16)
		require.True(t, ok)
		raw := n.sign(a, to, value, data, gas.Uint64())
		require.NoError(t, a.Close())
		if !at.After(n.at) {
			at = n.at.Add(time.Nanosecond)
		}
		now := at
		setup := func(a *app.App, ctx sdk.Context) {
			ctx = ctx.WithBlockTime(now)
			for _, operation := range setupOps {
				var address string
				var reference struct{ BytecodeRef string }
				require.NoError(t, json.Unmarshal(operation.Params[0], &address))
				require.NoError(t, json.Unmarshal(operation.Params[1], &reference))
				target := common.HexToAddress(address)
				if target != feed && target != pax {
					a.EvmKeeper.SetCode(ctx, target, common.FromHex(code.Blobs[reference.BytecodeRef]))
				}
			}
			if feedData != nil {
				field := func(i int) *big.Int { return new(big.Int).SetBytes(feedData[4+i*32 : 4+(i+1)*32]) }
				aggregate := feedtypes.Aggregate{IndexPrice: sdk.NewIntFromBigInt(field(1)), MarkPrice: sdk.NewIntFromBigInt(field(2)), Basis: sdk.ZeroInt(),
					TimestampMs: field(3).Uint64(), Height: ctx.BlockHeight(), Sources: uint32(field(4).Uint64())}
				encoded, err := json.Marshal(aggregate)
				require.NoError(t, err)
				ctx.KVStore(a.GetKey(feedtypes.StoreKey)).Set(feedtypes.AggregateKey(field(0).Uint64()), encoded)
				price, err := a.PricefeedKeeper.GetPrice(ctx, field(0).Uint64())
				require.NoError(t, err)
				require.Equal(t, field(5).Sign() != 0, price.Fresh, "H2 native feed freshness: time=%s record=%+v", ctx.BlockTime(), price)
			}
		}
		want := expected.Receipts[index]
		ev.Blocks = append(ev.Blocks, n.block(at, [][]byte{raw}, []testCase{{Kind: op.Kind, Status: status(want.Status), expected: &want}}, setup, nil))
		index++
	}
	require.Len(t, expected.Receipts, index)
	require.NotEmpty(t, paxTemplate)
	for _, native := range txs.NativeTransactions {
		kind := native["kind"].(string)
		a := n.open(n.home)
		data := bytes.Clone(paxTemplate)
		put := func(i int, value *big.Int) { copy(data[4+i*32:4+(i+1)*32], common.LeftPadBytes(value.Bytes(), 32)) }
		put(2, bi(1000000))
		put(3, bi(1))
		value := bi(0)
		if kind == "pax-pointer-take" {
			put(14, bi(0))
			copy(data[4+15*32:4+16*32], data[4+10*32:4+11*32])
			put(16, new(big.Int).SetBytes(pax.Bytes()))
		} else {
			value = new(big.Int).Mul(bi(1000000), bi(1000000000000))
		}
		if kind == "pax-native-exact-out-refund" {
			copy(data[:4], common.FromHex("0x62c7cc1b"))
			put(3, bi(2000000))
			value.Mul(value, bi(2))
		}
		router := common.HexToAddress(code.Contracts["EvoRouter"].Address)
		before := new(big.Int).Set(a.EvmKeeper.GetBalance(a.GetCheckCtx(), n.account))
		raw := n.sign(a, &router, value, data, 20000000)
		require.NoError(t, a.Close())
		block := n.block(n.at.Add(time.Nanosecond), [][]byte{raw}, []testCase{{Kind: kind, Status: status(1)}}, nil, nil)
		reopened := n.open(n.home)
		after := reopened.EvmKeeper.GetBalance(reopened.GetCheckCtx(), n.account)
		gas := new(big.Int).Mul(u(block.Applycheck.Forms[0].Results[0].Receipt.GasUsed), bi(500000000000))
		spent := new(big.Int).Sub(new(big.Int).Sub(before, after), gas)
		if kind == "pax-pointer-take" {
			require.Negative(t, spent.Sign())
		} else {
			require.Positive(t, spent.Sign())
			require.LessOrEqual(t, spent.Cmp(value), 0)
		}
		if kind == "pax-native-exact-out-refund" {
			require.Negative(t, spent.Cmp(value), "exact-out must refund the excess in the same call")
		}
		block.NativePAX = map[string]string{"before_wei": before.String(), "after_wei": after.String(),
			"gas_wei": gas.String(), "value_wei": value.String(), "spent_wei": spent.String()}
		require.NoError(t, reopened.Close())
		ev.Blocks = append(ev.Blocks, block)
	}
}

func TestQualification(t *testing.T) {
	require.NotEmpty(t, *configPath)
	var cfg configuration
	readJSON(t, *configPath, &cfg)
	old := app.EnableOCC
	oldSkip := tmtypes.SkipLastResultsHashValidation.Load()
	t.Cleanup(func() { app.EnableOCC = old; tmtypes.SkipLastResultsHashValidation.Store(oldSkip) })
	tmtypes.SkipLastResultsHashValidation.Store(true)
	for _, scenario := range cfg.Scenarios {
		for _, phase := range []string{"before", "crossing", "after"} {
			flags := []bool{false, true}
			if scenario == "stage1_first_of_kind" {
				flags = []bool{false}
			}
			for _, open := range flags {
				t.Run(fmt.Sprintf("%s/%s/open=%t", scenario, phase, open), func(t *testing.T) {
					ev := evidence{Scenario: scenario, Phase: phase, FirstInBlock: open}
					defer func() {
						writeJSON(t, filepath.Join(cfg.Output, fmt.Sprintf("evidence-%s-%s-%t.json", scenario, phase, open)), ev)
					}()
					if scenario == "stage1_first_of_kind" {
						runHandoff(t, cfg, &ev)
					} else {
						runStage2(t, cfg, &ev)
					}
					ev.SemanticChecks = true
				})
			}
		}
	}
}
'''


if __name__ == "__main__":
    sys.exit(main())
