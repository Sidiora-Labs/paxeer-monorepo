import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[3]
TOOL = ROOT / "tools/release/upgrade_info.py"
WORKFLOW = ROOT / ".github/workflows/paxeer-release-check.yml"
RELEASE_IDENTITY = json.loads((TOOL.with_name("version.json")).read_text())
RELEASE_VERSION = RELEASE_IDENTITY["version"]
SPEC = importlib.util.spec_from_file_location("upgrade_info", TOOL)
upgrade_info = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(upgrade_info)


def run_release(tool, sums, *arguments):
    return subprocess.run(
        [sys.executable, str(tool), "release", "--sums", str(sums), *arguments],
        capture_output=True,
        text=True,
        check=False,
    )


def test_plan_name_table_matches_node_declarations():
    node = (ROOT / "node/upgrades.go").read_text()
    common = (ROOT / "precompiles/common/precompiles.go").read_text()
    payment = (ROOT / "precompiles/launchpad/order_payment.go").read_text()
    names = (ROOT / "precompiles/names/layout.go").read_text()
    assert "const NamesUpgrade = namesprecompile.NamesUpgrade" in node
    symbols = "MergeUpgrade|AnchorStoreDeleteUpgrade|CallerPaymentUpgrade|MakerProtectionUpgrade|NamesUpgrade"
    declarations = dict(
        re.findall(rf'^\s*(?:const )?({symbols}) = "([^"]+)"$', node + "\n" + common + "\n" + payment + "\n" + names, re.M)
    )
    assert declarations == {
        "CallerPaymentUpgrade": "v7.1.0",
        "MakerProtectionUpgrade": "v7.2.0",
        "NamesUpgrade": "v7.4.0",
        "MergeUpgrade": "v7.0",
        "AnchorStoreDeleteUpgrade": "v7.0-anchor-store-delete",
    }
    assert upgrade_info.REGISTERED_PLAN_NAMES == declarations
    assert re.search(r"^const MergeUpgrade = pcommon\.MergeUpgrade$", node, re.M)
    for symbol in declarations:
        assert f"SetUpgradeHandler({symbol}," in node


def test_version_json_carries_names_plan():
    identity = json.loads(TOOL.with_name("version.json").read_text())
    assert identity == {"version": "v7.4.0", "upgrade": "v7.4.0"}
    assert upgrade_info.release_identity() == identity


def test_release_separates_minor_plan_from_monorepo_asset(tmp_path):
    binary = tmp_path / f"paxd-{RELEASE_VERSION}-linux-amd64"
    shutil.copy2(sys.executable, binary)
    checksums = subprocess.run(
        ["sha256sum", binary.name],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    sums = tmp_path / "SHA256SUMS"
    sums.write_text(checksums)
    output = tmp_path / "release.json"
    for arguments in ((), ("--name", "v7.4.0")):
        result = run_release(TOOL, sums, "--tag", f"paxeer-network/{RELEASE_VERSION}", *arguments)
        assert result.returncode == 0, result.stderr
        document = json.loads(result.stdout)
        assert document["name"] == "v7.4.0"
        assert json.loads(document["info"]) == {
            "binaries": {
                "linux/amd64": (
                    "https://github.com/Sidiora-Labs/paxeer-monorepo/releases/"
                    f"download/paxeer-network/{RELEASE_VERSION}/paxd-{RELEASE_VERSION}-linux-amd64"
                    f"?checksum=sha256:{checksums.split()[0]}"
                )
            }
        }
        output.write_text(result.stdout)
        assert upgrade_info.release_document_name(
            output, checksums.split()[0], upgrade_info.release_identity()
        ) == "v7.4.0"
    home = tmp_path / "home"
    command = [sys.executable, str(TOOL), "node", "--home", str(home),
               "--halt-height", "20", "--release-doc", str(output),
               "--sha256", checksums.split()[0]]
    subprocess.run(command, check=True)
    assert json.loads((home / "data/upgrade-info.json").read_text()) == {
        "name": "v7.4.0", "height": 21, "info": '{"upgradeType":"minor"}',
    }
    assert run_release(TOOL, sums, "--name", "v7.0").returncode == 1
    result = subprocess.run(command + ["--plan-info", str(output)], capture_output=True)
    assert result.returncode == 1 and b"without merge keys" in result.stderr


def test_historical_merge_plan(tmp_path):
    tool = tmp_path / TOOL.name
    shutil.copy2(TOOL, tool)
    tool.with_name("version.json").write_text(json.dumps({"version": "v7.0.2", "upgrade": "v7.0"}))
    sums = tmp_path / "SHA256SUMS"
    checksums = f"{'a' * 64}  paxd-v7.0.2-linux-amd64\n"
    sums.write_text(checksums)
    output = tmp_path / "release.json"
    result = run_release(tool, sums, "--out", str(output))
    assert result.returncode == 0, result.stderr
    document = json.loads(output.read_text())
    example = json.loads(
        (TOOL.parent / "upgradeinfo/merge-plan-info.example.json").read_text()
    )
    receipt_key = {**example["receipt_keys"][0], "first_height": 21}
    plan = tmp_path / "plan-info.json"
    generated = subprocess.run(
        [
            sys.executable,
            str(tool),
            "plan-info",
            "--leader",
            example["leaders"][0],
            "--receipt-key",
            json.dumps(receipt_key),
            "--plan-height",
            "20",
            "--activation-height",
            "21",
            "--release-doc",
            str(output),
            "--out",
            str(plan),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert generated.returncode == 0, generated.stderr
    plan_document = json.loads(plan.read_text())
    assert plan_document["leaders"] == [example["leaders"][0]]
    assert plan_document["receipt_keys"] == [receipt_key]
    assert plan_document["plan_height"] == 20
    assert plan_document["activation_height"] == 21
    assert plan_document["binaries"] == json.loads(document["info"])["binaries"]
    home = tmp_path / "home"
    result = subprocess.run(
        [
            sys.executable,
            str(tool),
            "node",
            "--home",
            str(home),
            "--halt-height",
            "20",
            "--release-doc",
            str(output),
            "--sha256",
            checksums.split()[0],
            "--plan-info",
            str(plan),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    node_document = json.loads((home / "data/upgrade-info.json").read_text())
    assert node_document == {
        "name": "v7.0",
        "height": 21,
        "info": json.dumps(plan_document, separators=(",", ":")),
    }


def test_release_refuses_v7_without_writing_output(tmp_path):
    sums = tmp_path / "SHA256SUMS"
    sums.write_text(f"{'a' * 64}  paxd-{RELEASE_VERSION}-linux-amd64\n")
    output = tmp_path / "release.json"
    result = run_release(TOOL, sums, "--name", "v7", "--out", str(output))
    assert result.returncode == 1
    assert "name v7 is not the release upgrade v7.4.0" in result.stderr
    assert result.stdout == ""
    assert not output.exists()


@pytest.mark.parametrize(
    "name", ["v6.12.0", RELEASE_VERSION, *upgrade_info.REGISTERED_PLAN_NAMES.values()]
)
def test_release_identity_accepts_semver_and_registered_plans(tmp_path, name):
    tool = tmp_path / TOOL.name
    shutil.copy2(TOOL, tool)
    tool.with_name("version.json").write_text(
        json.dumps({"version": RELEASE_VERSION, "upgrade": name})
    )
    sums = tmp_path / "SHA256SUMS"
    sums.write_text(f"{'a' * 64}  paxd-{RELEASE_VERSION}-linux-amd64\n")
    result = run_release(tool, sums, "--name", name)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["name"] == name


@pytest.mark.parametrize(
    "field,value",
    [
        ("upgrade", "v7"),
        ("upgrade", "v7.1"),
        ("upgrade", "v7.0-unknown"),
        ("upgrade", None),
        ("version", "v7.0"),
        ("version", "v7.0-anchor-store-delete"),
    ],
)
def test_release_identity_refuses_unregistered_names(tmp_path, field, value):
    tool = tmp_path / TOOL.name
    shutil.copy2(TOOL, tool)
    identity = {"version": RELEASE_VERSION, "upgrade": "v7.0"}
    identity[field] = value
    tool.with_name("version.json").write_text(json.dumps(identity))
    sums = tmp_path / "SHA256SUMS"
    sums.write_text(f"{'a' * 64}  paxd-{RELEASE_VERSION}-linux-amd64\n")
    result = run_release(tool, sums)
    assert result.returncode == 1
    assert f"invalid release {field}" in result.stderr
    assert result.stdout == ""


def test_release_url_names_paxeer_monorepo():
    assert upgrade_info.RELEASE_URL == (
        "https://github.com/Sidiora-Labs/paxeer-monorepo/releases/download"
    )


def test_workflow_greps_declaring_lines():
    workflow = WORKFLOW.read_text()
    match = re.search(r"if ! (grep .*?); then", workflow, re.S)
    assert match is not None
    command = match[1]
    assert "^[[:space:]]*(const )?" in command
    assert "precompiles/names/layout.go" in command
    assert "(MergeUpgrade|AnchorStoreDeleteUpgrade|V6120Upgrade|CallerPaymentUpgrade|MakerProtectionUpgrade|NamesUpgrade)" in command
    assert "node/upgrades.go precompiles/common/precompiles.go" in command
    assert "node/upgrades_v6120.go" not in command
    for name in upgrade_info.REGISTERED_PLAN_NAMES.values():
        result = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", command],
            cwd=ROOT,
            env={**os.environ, "upgrade": name},
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, result.stderr
    for name in ("v7", "v7.0.*", "v7.0-unknown", "pcommon.MergeUpgrade"):
        result = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", command],
            cwd=ROOT,
            env={**os.environ, "upgrade": name},
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 1, result.stderr
