"""Check the broker record against the production image and source readers."""

from __future__ import annotations

import fnmatch
from pathlib import Path
import re
import shlex
import tomllib


ROOT = Path(__file__).resolve().parents[4]
RECORD = ROOT / "deploy/projects/wallet/wallet-connect.kvx"
SOURCE = ROOT / "services/wallet/connect/src"
IMAGE = ROOT / "docker/wallet-connect/Dockerfile"


def definition():
    document = tomllib.loads(RECORD.read_text())
    assert set(document) == {"service", "vars", "inputs"}
    assert all(set(section) == {"wallet-connect"} for section in document.values())
    return tuple(document[key]["wallet-connect"] for key in ("service", "vars", "inputs"))


def test_broker_settings_match_service_reads_without_inline_values():
    _, variables, inputs = definition()
    reads = set()
    for path in SOURCE.rglob("*.ts"):
        text = path.read_text()
        reads.update(re.findall(r"\b(?:process\.)?env\.([A-Z][A-Z0-9_]*)", text))
        reads.update(re.findall(r"\b(?:process\.)?env\[['\"]([A-Z][A-Z0-9_]*)['\"]\]", text))
    assert reads == variables.keys()
    external = set()
    for name, value in variables.items():
        if name == "CONNECT_DATABASE_URL":
            assert value == "${{wallet-postgres.DATABASE_URL}}"
            continue
        key = f"WALLET_WALLET_CONNECT_{name}"
        assert value == f"env:{key}"
        external.add(key)
    assert external == inputs.keys()
    assert set(inputs.values()) <= {"operator", "generated", "provider", "chain"}
    lines = RECORD.read_text().splitlines()
    for name in inputs:
        index = next(index for index, line in enumerate(lines) if line.startswith(name + " ="))
        assert lines[index - 1].startswith("# ") and " as " in lines[index - 1]


def test_broker_shares_gateway_project_and_database_dependency():
    service, variables, _ = definition()
    gateway = tomllib.loads((RECORD.parent / "wallet-gateway.kvx").read_text())
    assert service["kind"] == "repo"
    assert service["needs"] == gateway["service"]["wallet-gateway"]["needs"] == ["wallet-postgres"]
    assert variables["CONNECT_DATABASE_URL"] == gateway["vars"]["wallet-gateway"]["DATABASE_URL"]
    assert service["health"] == "/healthz"
    assert service["replicas"] == 1 and service["public"] == 1
    assert service["restart"] == "ALWAYS"
    assert "volume" not in service
    assert "app.get('/healthz'" in (SOURCE / "server.ts").read_text()
    assert "connectionString: config.databaseUrl" in (SOURCE / "server.ts").read_text()


def test_broker_image_copies_existing_watched_inputs_and_ships_migrations():
    service, _, _ = definition()
    assert service["root"] == "."
    assert ROOT / service["dockerfile"] == IMAGE
    text = IMAGE.read_text()
    paths = []
    for line in text.splitlines():
        if not line.startswith("COPY ") or "--from=" in line or "<<" in line:
            continue
        paths.extend(shlex.split(line)[1:-1])
    assert paths
    for name in paths:
        assert (ROOT / name).exists()
        assert any(fnmatch.fnmatchcase(name, pattern) for pattern in service["watch"])
    assert "/app/src/db/migrations ./src/db/migrations" in text
    assert (SOURCE / "db/migrations/001_connect.sql").is_file()
    assert "../../src/db/migrations/001_connect.sql" in (SOURCE / "db/store.ts").read_text()
    assert "USER node" in text
    assert "pnpm install --ignore-workspace --frozen-lockfile" in text
    assert "app.listen({ host: '0.0.0.0', port: config.port })" in text
    assert "const { app } = createConnectService({ config })" in text
    assert "SIGTERM" in text and "app.close()" in text
    assert all("@sha256:" in line for line in text.splitlines() if line.startswith("FROM "))


def test_broker_build_context_is_an_input_allowlist():
    ignore = IMAGE.with_name("Dockerfile.dockerignore").read_text().splitlines()
    assert ignore[0] == "*"
    assert "!services/wallet/connect/src/**" in ignore
    for suffix in ("package.json", "pnpm-lock.yaml", "tsconfig.json"):
        assert f"!services/wallet/connect/{suffix}" in ignore
    for excluded in ("**/.env", "**/.env.*", "**/node_modules", "**/*.key", "**/secrets/**"):
        assert excluded in ignore
    assert "!**" not in ignore and "!services/**" not in ignore
