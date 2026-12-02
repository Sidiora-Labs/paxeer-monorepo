"""Check the inventory image and its state-directory startup behaviour."""

import json
import shlex
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[4]
DEFINITION = ROOT / "deploy/projects/wallet/wallet-inventory.kvx"
START = ROOT / "docker/wallet-inventory/init.sh"
PRIVILEGE_OPTIONS = [
    "--reuid=65532",
    "--regid=65532",
    "--clear-groups",
    "--no-new-privs",
]


def test_inventory_image_enters_through_the_start_script():
    definition = tomllib.loads(DEFINITION.read_text(encoding="utf-8"))
    dockerfile = ROOT / definition["service"]["wallet-inventory"]["dockerfile"]
    text = dockerfile.read_text(encoding="utf-8").replace("\\\n", " ")
    instructions = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#"):
            instruction, argument = stripped.split(None, 1)
            instructions.append((instruction.upper(), argument))

    assert not {name for name, _ in instructions} & {"VOLUME", "USER"}
    assert [json.loads(arg) for name, arg in instructions if name == "ENTRYPOINT"] == [
        [
            "/usr/local/bin/wallet-inventory-init",
            "/usr/local/bin/layerx-env-files",
            "/usr/local/bin/inventory",
        ]
    ]
    assert [json.loads(arg) for name, arg in instructions if name == "CMD"] == [["serve"]]
    assert (
        "COPY",
        "--chmod=0555 docker/wallet-inventory/init.sh /usr/local/bin/wallet-inventory-init",
    ) in instructions

    last_stage = max(
        index for index, (name, _) in enumerate(instructions) if name == "FROM"
    )
    runs = [arg for name, arg in instructions[last_stage + 1 :] if name == "RUN"]
    install = next(arg for arg in runs if "apt-get install" in arg)
    packages = shlex.split(install.split("apt-get install", 1)[1].split("&&", 1)[0])
    assert "util-linux" in packages
    assert "ca-certificates" in packages
    help_check = next(arg for arg in runs if "setpriv --help" in arg)
    assert runs.index(help_check) > runs.index(install)
    lexer = shlex.shlex(help_check, posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    help_words = list(lexer)
    assert "grep" in help_words
    assert "exit 1" in help_check
    for option in PRIVILEGE_OPTIONS:
        assert option.split("=", 1)[0] in help_words
    assert any("mkdir -p /run/secrets /data" in arg for arg in runs)
    assert any("chown 65532:65532 /run/secrets /data" in arg for arg in runs)
    assert START.read_text(encoding="utf-8").startswith("#!/bin/sh\nset -eu\n")


def start_environment(tmp_path, uid):
    programs = tmp_path / "bin"
    programs.mkdir()
    record = tmp_path / "calls.jsonl"
    for name in ("id", "mkdir", "chown", "setpriv", "run-inventory"):
        program = programs / name
        program.write_text(
            f"#!{sys.executable}\n"
            "import json\n"
            "import sys\n"
            f"with open({str(record)!r}, 'a', encoding='utf-8') as record:\n"
            f"    record.write(json.dumps([{name!r}, *sys.argv[1:]]) + '\\n')\n"
            + (f"print({uid!r})\n" if name == "id" else ""),
            encoding="utf-8",
        )
        program.chmod(0o755)
    return {"PATH": str(programs)}, record


def calls(record):
    return [json.loads(line) for line in record.read_text(encoding="utf-8").splitlines()]


def run_start(tmp_path, environment, arguments):
    return subprocess.run(
        ["/bin/sh", str(START), *arguments],
        cwd=tmp_path,
        env=environment,
        text=True,
        capture_output=True,
        timeout=10,
    )


def test_inventory_start_as_root_prepares_the_state_directory_then_drops(tmp_path):
    environment, record = start_environment(tmp_path, "0")
    state_dir = str(tmp_path / "state directory" / "nested")
    environment["WALLET_INVENTORY_STATE_DIR"] = state_dir
    arguments = ["command with spaces", ""]
    result = run_start(tmp_path, environment, arguments)
    assert result.returncode == 0, result.stderr
    assert result.stdout == result.stderr == ""
    assert calls(record) == [
        ["id", "-u"],
        ["mkdir", "-p", state_dir],
        ["chown", "-R", "65532:65532", state_dir],
        ["setpriv", *PRIVILEGE_OPTIONS, *arguments],
    ]
    assert not Path(state_dir).exists()

    record.unlink()
    result = run_start(tmp_path, environment, [])
    assert result.returncode != 0
    assert result.stdout == ""
    assert len(result.stderr.splitlines()) == 1
    assert result.stderr.strip()
    recorded = calls(record) if record.exists() else []
    assert all(call == ["id", "-u"] for call in recorded)
    assert not Path(state_dir).exists()


def test_inventory_start_as_another_user_changes_nothing(tmp_path):
    environment, record = start_environment(tmp_path, "65532")
    state_dir = tmp_path / "untouched state"
    environment["WALLET_INVENTORY_STATE_DIR"] = str(state_dir)
    arguments = ["argument with spaces", "literal * $value ;"]
    result = run_start(tmp_path, environment, ["run-inventory", *arguments])
    assert result.returncode == 0, result.stderr
    assert result.stdout == result.stderr == ""
    assert calls(record) == [["id", "-u"], ["run-inventory", *arguments]]
    assert not state_dir.exists()


@pytest.mark.parametrize("state_dir", [None, ""])
def test_inventory_start_defaults_the_state_directory(tmp_path, state_dir):
    environment, record = start_environment(tmp_path, "0")
    if state_dir is not None:
        environment["WALLET_INVENTORY_STATE_DIR"] = state_dir
    result = run_start(tmp_path, environment, ["inventory", "serve"])
    assert result.returncode == 0, result.stderr
    assert result.stdout == result.stderr == ""
    assert calls(record) == [
        ["id", "-u"],
        ["mkdir", "-p", "/data"],
        ["chown", "-R", "65532:65532", "/data"],
        ["setpriv", *PRIVILEGE_OPTIONS, "inventory", "serve"],
    ]
