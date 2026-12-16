"""Every wallet repair keeps its suites in the public workflow's test scope."""

from pathlib import Path
import re
import shlex
import tomllib

import yaml

from test_pnpm_workspace_roots import expand_matrix, matrix_rows, run_directory


ROOT = Path(__file__).resolve().parents[2]
WALLET = ROOT / "apps/wallet"
CORE = ROOT / "sdk/wallet-core"
SOURCE = WALLET / "src"
RECORDS = ROOT / "spec/layerx-merge/programme/records"
SOURCE_RECORDS = RECORDS / "apps/wallet/src"
ACCOUNT_SUITE = SOURCE / "account/test/endpoint-wire-contract.test.ts"
ACCOUNT_RECORD = SOURCE_RECORDS / "account/test/repair-22-33-162.kvx"


def repair_suites():
    records = sorted(SOURCE_RECORDS.rglob("repair*.kvx"))
    assert records, "Wallet repair inventory must not be empty"
    moved_to_core = {
        SOURCE / "lib/swap" / name: CORE / "src/swap" / name
        for name in (
            "atomic-bridge-confirmation.test.ts",
            "sdk/swap-confirmation-and-order-records.test.ts",
        )
    }
    renames = {}
    for task in ("22.43.19", "22.43.20", "22.43.21"):
        manifest = tomllib.loads((RECORDS / "renames" / f"{task}.kvx").read_text())
        renames.update({
            ROOT / entry["from"]: ROOT / entry["to"]
            for entry in manifest["file"].values()
        })
    inventory = {}
    for record in records:
        source_record = ROOT / record.relative_to(RECORDS)
        text = record.read_text()
        explicit = set()
        for name in re.findall(r"(?<![\w./-])[\w./\[\]-]+\.test\.tsx?", text):
            if name.startswith(("apps/wallet/src/", "src/")):
                suite = WALLET / name.removeprefix("apps/wallet/")
            elif "/" not in name:
                suite = source_record.parent / name
                suite = renames.get(suite, suite)
                if not suite.is_file():
                    matches = sorted(SOURCE.rglob(name))
                    assert len(matches) == 1, (
                        f"{record.relative_to(ROOT)} references {name}, which must "
                        f"resolve to exactly one wallet suite: {matches}"
                    )
                    suite = matches[0]
            else:
                suite = source_record.parent / name
            explicit.add(renames.get(suite, suite))
        candidates = (source_record.with_suffix(ext) for ext in (".test.ts", ".test.tsx"))
        canonical = {renames.get(suite, suite) for suite in candidates}
        canonical = {suite for suite in canonical if suite.is_file()}
        suites = explicit | canonical
        if not suites:
            suite = source_record.with_suffix(".test.ts")
            suites = {renames.get(suite, suite)}
        if not explicit:
            assert any(suite.parent == source_record.parent for suite in suites), (
                f"{record.relative_to(ROOT)} must retain a colocated repair suite"
            )
        inventory[record] = {moved_to_core.get(suite, suite) for suite in suites}
    return inventory


def test_wallet_repair_suites_exist():
    inventory = repair_suites()
    assert ACCOUNT_SUITE in inventory[ACCOUNT_RECORD]
    for record, suites in inventory.items():
        for suite in suites:
            assert suite.is_file(), (
                f"{record.relative_to(ROOT)} references missing {suite.relative_to(ROOT)}"
            )
            assert suite.suffix in {".ts", ".tsx"}
            assert suite.is_relative_to(SOURCE) or suite.is_relative_to(CORE / "src")


def test_wallet_repair_suites_named_in_workflow_scope():
    workflow = yaml.load(
        (ROOT / ".github/workflows/wallet-test.yml").read_text(),
        Loader=yaml.BaseLoader,
    )
    assert {"pull_request", "push", "workflow_dispatch"} <= workflow["on"].keys()
    job = workflow["jobs"]["vitest"]
    assert "apps/wallet" in job["strategy"]["matrix"]["directory"]
    assert "if" not in job
    assert "continue-on-error" not in job
    run = next(step for step in job["steps"] if step.get("name") == "Run Vitest suite")
    assert run["working-directory"] == "${{ matrix.directory }}"
    assert run["run"] == "${{ matrix.command }}"
    assert "if" not in run
    assert "continue-on-error" not in run

    included = set()
    for directory, command in (
        (WALLET, ["pnpm", "exec", "vitest", "run"]),
        (CORE, ["pnpm", "--ignore-workspace", "exec", "vitest", "run"]),
    ):
        row, = [
            row for row in matrix_rows(job)
            if row["directory"] == directory.relative_to(ROOT).as_posix()
        ]
        assert run_directory(workflow, job, run, row) == directory
        assert shlex.split(expand_matrix(run["run"], row)) == command
        config = (directory / "vitest.config.ts").read_text()
        include = re.search(r"\binclude:\s*\[([^]]+)\]", config)
        assert include, "Vitest must explicitly include the wallet repair suites"
        patterns = re.findall(r"['\"]([^'\"]+)['\"]", include[1])
        assert patterns, "Vitest include patterns must not be empty"
        assert "exclude:" not in config, "Repair suites must not be excluded from the public run"
        for pattern in patterns:
            included.update(directory.glob(pattern))
    inventory = repair_suites()
    assert any(ACCOUNT_SUITE in suites for suites in inventory.values())
    for record, suites in inventory.items():
        for suite in suites:
            assert suite in included, (
                f"{record.relative_to(ROOT)} suite {suite.relative_to(ROOT)} "
                "is outside Vitest workflow scope"
            )
