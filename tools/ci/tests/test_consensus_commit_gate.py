import importlib.util
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "tools/ci/consensus_commit_gate.py"
LIST_PATH = "docs/release/consensus-commits.md"
HEADER = (
    "| Full commit hash | State-machine change | Non-test consensus paths | Upgrade |\n"
    "| --- | --- | --- | --- |\n"
)
SEEDED_COMMITS = {
    "0b48316e2eea28256461f1a1a99c753b2666f98c",
    "12fbbeb80389f9021d791db00d3f32101ea51668",
    "cdd97253c4219a77363a62377c36d212cda5a7ba",
    "97d256444123c41a8db5c9b3d0c4ef2d05df4e0f",
    "68c8887a9520542d2878da3d6a44920ddd71b4b1",
}


def git(repo, *args):
    return subprocess.run(
        [
            "git",
            "-C",
            str(repo),
            "-c",
            "user.name=Consensus Gate Test",
            "-c",
            "user.email=consensus-gate@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=/dev/null",
            *args,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def commit_file(repo, path, content):
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    git(repo, "add", "--", path)
    git(repo, "commit", "-m", f"Change {path}")
    return git(repo, "rev-parse", "HEAD")


def init_repo(repo):
    git(repo, "init", "--initial-branch=main")
    return commit_file(repo, LIST_PATH, HEADER)


def run_gate(repo, base, head, *options):
    return subprocess.run(
        [sys.executable, str(SCRIPT), base, head, *options],
        cwd=repo,
        capture_output=True,
        text=True,
        timeout=30,
    )


def test_unlisted_consensus_commit_is_refused(tmp_path):
    base = init_repo(tmp_path)
    paths = (
        "modules/layerxcustody/keeper/claims.go",
        "modules/layerxcustody/types/errors.go",
        "modules/perps/keeper/orders.go",
        "precompiles/perps/positions.go",
        "node/app.go",
        "node/sequencer/consensus_source.go",
        "programs/crates/layerx-programs-market/src/settle.rs",
    )
    changes = {}
    for path in paths:
        sha = commit_file(tmp_path, path, "consensus rule\n")
        changes[sha] = path
        result = run_gate(tmp_path, base, sha)
        assert result.returncode == 1, result.stdout + result.stderr
        for changed_sha, changed_path in changes.items():
            assert changed_sha in result.stdout
            assert changed_path in result.stdout

    git(tmp_path, "rm", "--", paths[0])
    git(tmp_path, "commit", "-m", "Remove a consensus rule")
    deleted = git(tmp_path, "rev-parse", "HEAD")
    result = run_gate(tmp_path, sha, deleted)
    assert result.returncode == 1, result.stdout + result.stderr
    assert deleted in result.stdout
    assert paths[0] in result.stdout


def test_listed_or_test_only_commit_passes(tmp_path):
    base = init_repo(tmp_path)
    path = "modules/layerxcustody/keeper/claims.go"
    sha = commit_file(tmp_path, path, "consensus rule\n")
    ledger = HEADER + f"| `{sha}` | Claim rule | `{path}` | V6120Upgrade |\n"
    listed_head = commit_file(tmp_path, LIST_PATH, ledger)
    result = run_gate(tmp_path, base, listed_head)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout == ""

    # The checkout has the later list; the earlier head must still be refused.
    earlier = run_gate(tmp_path, base, sha)
    assert earlier.returncode == 1, earlier.stdout + earlier.stderr
    assert sha in earlier.stdout

    # A dirty list cannot remove approval stored in the requested head either.
    (tmp_path / LIST_PATH).write_text(HEADER, encoding="utf-8")
    result = run_gate(tmp_path, base, listed_head)
    assert result.returncode == 0, result.stdout + result.stderr
    (tmp_path / LIST_PATH).write_text(ledger, encoding="utf-8")

    for ignored_path in (
        "modules/layerxcustody/keeper/keeper_test.go",
        "modules/perps/keeper/orders_test.go",
        "precompiles/perps/positions_test.go",
        "node/sequencer/source_test.go",
        "docs/consensus-notes.md",
        "modules/perps/keeper/record.kvx",
        "precompiles/perps/README.md",
        "node/app.go.backup",
        "modules/layerxcustody/keepers/claims.go",
    ):
        head = commit_file(tmp_path, ignored_path, "test or documentation\n")
        result = run_gate(tmp_path, listed_head, head)
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stdout == ""

    custom = "docs/release/custom-ledger.md"
    custom_head = commit_file(tmp_path, custom, ledger)
    result = run_gate(tmp_path, base, custom_head, "--list", custom)
    assert result.returncode == 0, result.stdout + result.stderr

    # A merge-only consensus edit needs its own ledger entry.
    git(tmp_path, "checkout", "-b", "side")
    commit_file(tmp_path, "docs/side.md", "side branch\n")
    git(tmp_path, "checkout", "main")
    commit_file(tmp_path, "docs/main.md", "main branch\n")
    git(tmp_path, "merge", "--no-ff", "--no-commit", "side")
    merge_head = commit_file(tmp_path, path, "merge-only consensus rule\n")
    result = run_gate(tmp_path, custom_head, merge_head)
    assert result.returncode == 1, result.stdout + result.stderr
    assert merge_head in result.stdout
    assert path in result.stdout

    merge_ledger = ledger + (
        f"| `{merge_head}` | Merge-only claim rule | `{path}` | V6120Upgrade |\n"
    )
    (tmp_path / LIST_PATH).write_text(merge_ledger, encoding="utf-8")
    dirty = run_gate(tmp_path, custom_head, merge_head)
    assert dirty.returncode == 1, dirty.stdout + dirty.stderr
    assert merge_head in dirty.stdout
    assert path in dirty.stdout

    recorded_head = commit_file(tmp_path, LIST_PATH, merge_ledger)
    accepted = run_gate(tmp_path, custom_head, recorded_head)
    assert accepted.returncode == 0, accepted.stdout + accepted.stderr
    assert accepted.stdout == ""

    pinned = run_gate(tmp_path, custom_head, merge_head)
    assert pinned.returncode == 1, pinned.stdout + pinned.stderr
    assert merge_head in pinned.stdout
    assert path in pinned.stdout

    (tmp_path / LIST_PATH).write_text(ledger, encoding="utf-8")
    dirty = run_gate(tmp_path, custom_head, recorded_head)
    assert dirty.returncode == 0, dirty.stdout + dirty.stderr
    assert dirty.stdout == ""


def test_seeded_list_names_the_cited_commits():
    spec = importlib.util.spec_from_file_location("consensus_commit_gate", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    listed = module.listed_commits(ROOT / LIST_PATH)
    assert SEEDED_COMMITS <= listed
    for sha in SEEDED_COMMITS:
        git(ROOT, "cat-file", "-e", f"{sha}^{{commit}}")
        git(ROOT, "merge-base", "--is-ancestor", sha, "HEAD")


def test_v7_ledger_covers_history_from_latest_v6120_commit():
    spec = importlib.util.spec_from_file_location("consensus_commit_gate", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    base = "68c8887a9520542d2878da3d6a44920ddd71b4b1"
    unlisted = module.unlisted_consensus_commits(ROOT, base, "HEAD", LIST_PATH)
    assert unlisted == {}, unlisted
    document = (ROOT / LIST_PATH).read_text(encoding="utf-8")
    assert "tools/ci/consensus_ledger_rows.py" in document
    sections = {
        section.split("\n", 1)[0]: [
            line
            for line in section.splitlines()
            if line.startswith("| `")
            and len(line.split("|")[1].strip(" `")) == 40
        ]
        for section in document.split("\n## ")[1:]
    }
    preserved = "12fbbeb80389f9021d791db00d3f32101ea51668"
    historical = sections.pop("v6.12.0 ledger")
    assert module._table_commits("\n".join(historical)) == SEEDED_COMMITS - {
        preserved
    }
    git(ROOT, "merge-base", "--is-ancestor", preserved, base)
    history = module._git(ROOT, *module.HISTORY_ARGS, f"{base}..HEAD", "--")
    changes = {
        preserved: module.consensus_paths_touched(ROOT, preserved),
        **module.consensus_changes_from_history(history),
    }
    plans = {
        "Goal 2 draft ledger": "v7.3.0",
        "v7.0.0 ledger": "`MergeUpgrade`",
        "v7.1.0 caller payment": "`CallerPaymentUpgrade`",
        "v7.2.0 maker protection": "v7.2.0",
        "v7.2.1 perps v2": "`PerpsV2Upgrade`",
        "Reviewed commits without a state-machine change": "",
    }
    assert {name for name, rows in sections.items() if rows} == set(plans)
    rows = [row for section in sections.values() for row in section]
    actual = [line.split("|")[1].strip(" `") for line in rows]
    assert len(actual) == len(set(actual))
    assert {sha for sha, paths in changes.items() if paths} <= set(actual)
    assert set(actual) <= set(changes)
    assert sections["v7.0.0 ledger"][0] == (
        f"| `{preserved}` | Read the sequenced flag from chain state and the "
        "applied merge-plan height, so node-local configuration cannot change "
        "the accepted block format. | `node/app.go`, "
        "`node/sequencer/consensus_source.go` | v7.0.0 coordinated binary "
        "upgrade through `MergeUpgrade` (`v7.0`); sequenced blocks activate "
        "as recorded in chain state. |"
    )
    for name, plan in plans.items():
        for row in sections[name]:
            cells = [cell.strip() for cell in row.split("|")]
            assert len(cells) == 6 and all(cells[1:5]), row
            assert plan in cells[4], row
            # Rows of commits that hold only records name a directory instead.
            paths = changes[cells[1].strip("`")]
            if paths:
                assert cells[3] == ", ".join(f"`{path}`" for path in paths), row
