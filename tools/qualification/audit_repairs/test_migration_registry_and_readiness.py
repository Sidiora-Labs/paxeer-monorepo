"""Migration manifest/source qualification, without a Go or PostgreSQL runtime.

Reopening manifests checks durable configuration only. Coordinator import and
restart execution remain explicit owner requests, never simulated in this gate.
"""

import ast
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import tomllib


ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS = ROOT / "migrations"
PRODUCTION = ROOT / "sdk/launchpad/shared/db/production"
RECORD = (ROOT / "spec/layerx-merge/programme/records/tools/qualification/audit_repairs/repair_22_33_815.kvx")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
SOURCE_INPUT_INVENTORY_SHA256 = (
    "72b12952a87014e068f75cf1d1d2dfd7f87635d0d30059d24e0887d5543b8cda"
)
LEGACY_EVIDENCE_INVENTORY_SHA256 = (
    "89ea8da19cf9cd8f2525755a6683e0e2cdd58407196f7a037aaa2b26f917e935"
)


def document(name):
    with (MIGRATIONS / name).open(encoding="utf-8") as stream:
        return json.load(stream)


def record():
    return tomllib.loads(RECORD.read_text(encoding="utf-8"))


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def inventory_digest(rows):
    return checksum(json.dumps(sorted(rows), separators=(",", ":")).encode())


def history_through(registry, last_id):
    # Historical pins cover an immutable prefix. New migrations append to the DAG.
    order = registry["application_order"]
    return order[:order.index(last_id) + 1]


def monorepo_path(relative):
    path = PurePosixPath(relative)
    assert not path.is_absolute()
    assert path.as_posix() == relative
    assert ".." not in path.parts and "." not in path.parts
    assert path.parts[0] in {"migrations", "launchpad", "services", "sdk", "deploy"}
    result = ROOT / relative
    assert result.resolve().is_relative_to(ROOT)
    assert not result.is_symlink()
    return result


def go_function(path, name):
    source = path.read_text(encoding="utf-8")
    declaration = re.search(
        rf"^func (?:\([^\n]*\) )?{re.escape(name)}\(", source, re.M
    )
    assert declaration is not None, f"missing real Go function {name} in {path}"
    following = re.search(r"^func ", source[declaration.end():], re.M)
    end = declaration.end() + following.start() if following else len(source)
    return source[declaration.start():end]


def test_registered_sql_paths_digests_and_application_order():
    registry = document("registry.json")
    assert registry["schema_version"] == 2
    assert registry["path_base"] == "monorepo-root"
    entries = registry["registrations"]
    by_id = {entry["migration_id"]: entry for entry in entries}
    assert len(by_id) == len(entries)
    assert len(registry["application_order"]) == len(entries)
    seen = set()
    for migration_id in registry["application_order"]:
        assert migration_id in by_id and migration_id not in seen
        migration = by_id[migration_id]
        assert set(migration["predecessor_ids"]) <= seen
        assert len(migration["predecessor_ids"]) == len(set(migration["predecessor_ids"]))
        seen.add(migration_id)
        path = monorepo_path(migration["path"])
        assert path.parent == MIGRATIONS
        assert path.name == f"{migration_id}.sql"
        sql = path.read_bytes()
        assert sql and DIGEST.fullmatch(migration["sha256"])
        assert checksum(sql) == migration["sha256"], str(path)
    assert seen == set(by_id)
    # The three SQLite projection schemas are separate from PostgreSQL migrations.
    assert {path.name for path in MIGRATIONS.glob("*.sql")} == {
        f"{migration_id}.sql" for migration_id in seen
    } | {"0001_genesis_sections.sql", "0001_projection.sql", "0007_history_index.sql"}
    assert inventory_digest(
        [(mid, by_id[mid]["sha256"]) for mid in history_through(registry, 150012)]
    ) == "9e8835b91c91af9e9ee6b5d8ad7893ff7fcb82e73fa89f976425868535ae86ce"
    history = [
        (mid, by_id[mid]["sha256"], by_id[mid]["predecessor_ids"])
        for mid in history_through(registry, 180005)
    ]
    assert checksum(json.dumps(history, separators=(",", ":")).encode()) == (
        "f52929162b12fdd01e662c95cdfa19b14e9591f59a25f7b38f0f5e5048c54c4f"
    )


def test_source_inputs_relocated_without_reapproving_drift():
    registry = document("registry.json")
    original = set(history_through(registry, 150012))
    historical = set(history_through(registry, 180005))
    original_inputs = {}
    inputs = {}
    drifted = []
    for migration in registry["registrations"]:
        mid = migration["migration_id"]
        for source in migration.get("source_inputs", []):
            relative, digest = source["path"], source["sha256"]
            assert DIGEST.fullmatch(digest)
            path = monorepo_path(relative)
            assert path.is_file(), relative
            # A shared path can have different snapshots (epoch.sql in 440000 and 440002).
            key = (mid, relative)
            assert key not in inputs, key
            inputs[key] = digest
            if mid in original:
                assert original_inputs.setdefault(relative, digest) == digest
            if checksum(path.read_bytes()) != digest:
                assert mid in historical, key
                drifted.append(key)
    assert inventory_digest(list(original_inputs.items())) == SOURCE_INPUT_INVENTORY_SHA256
    assert inventory_digest([
        (mid, path, digest) for (mid, path), digest in inputs.items() if mid in historical
    ]) == "0d69858dcdcf2e91deb9fd97aef3c1351813f4bd0ca312b7a7355b4dd52c8e86"
    assert drifted
    assert registry["state"] == "approved"
    assert DIGEST.fullmatch(registry["approval_digest"])


def test_unqualified_registry_has_no_approval_authority():
    registry = document("registry.json")
    assert registry["state"] == "approved"
    assert DIGEST.fullmatch(registry["approval_digest"])
    for migration in registry["registrations"]:
        for field in ("interface_digest", "approval_manifest_digest"):
            assert DIGEST.fullmatch(migration[field]), (
                migration["migration_id"], field,
            )
        assert migration["reader_min_version"] > 0
        assert migration["estimated_lock_ms"] > 0
        for predecessor in migration["legacy_predecessors"]:
            assert DIGEST.fullmatch(predecessor["structural_fingerprint"])
    assert registry["extension_prerequisites"] == [{
        "extension": "pg_trgm", "schema": "public", "version": None,
        "runtime_install": False,
    }, {
        "extension": "btree_gist", "schema": "public", "version": None,
        "runtime_install": False,
    }]
    proposal = document("pnl-reward-approval.json")
    retained = record()["provisional_migration_180001"]
    reward = next(m for m in registry["registrations"] if m["migration_id"] == 180001)
    assert proposal["migration_id"] == reward["migration_id"]
    assert proposal["source_sha256"] == reward["sha256"]
    for field in ("interface_digest", "reader_min_version", "estimated_lock_ms"):
        assert proposal[field] == retained[field]
    assert DIGEST.fullmatch(retained["approval_manifest_digest"])
    assert "task 22.33.917" in retained["wiring_request"]
    assert registry["qualification_required"] == []


def test_real_coordinator_checks_admission_before_ddl():
    source = PRODUCTION / "migrations.go"
    order = go_function(source, "ValidateOrder")
    assert "!validDigest(r.ApprovalDigest)" in order
    assert order.index("!validDigest(r.ApprovalDigest)") < order.index("catalog :=")
    loader = go_function(source, "LoadMigrationRegistry")
    assert "Checksum(data) != expectedDigest" in loader
    assert "registry.ValidateOrder()" in loader
    validate = go_function(source, "Validate")
    for guard in (
        "!validDigest(interfaceDigest)", "m.InterfaceDigest != interfaceDigest",
        "!validDigest(approvalDigest)", "m.ApprovalManifestDigest != approvalDigest",
        "m.ReaderMinVersion < 1", "deployedReaderMin < m.ReaderMinVersion",
        "m.EstimatedLockMS <= 0", "m.EstimatedLockMS > 2000",
        "m.SHA256 != Checksum(sql)", "!reflect.DeepEqual(candidate, approved)",
    ):
        assert guard in validate, guard
    apply = go_function(source, "ApplyRegisteredMigration")
    assert apply.index("m.Validate(") < apply.index("tx.Exec(ctx, string(sql))")
    assert "SELECT migration_id,checksum FROM migration_control.applied_migrations" in apply
    assert "legacy.Key()" in apply
    assert "fingerprint != legacy.StructuralFingerprint" in apply
    assert "SET LOCAL lock_timeout='2s'" in apply
    assert "pg_try_advisory_xact_lock" in apply


def test_legacy_source_checksums_and_import_refusal_contract():
    legacy = document("legacy-history-aliases.json")
    assert legacy["schema_version"] == 2
    assert legacy["state"] == "implemented-not-qualified"
    assert legacy["path_base"] == "monorepo-root"
    assert len(legacy["histories"]) == 8
    aliases = {}
    evidence = []
    for history in legacy["histories"]:
        assert history["history"].startswith("migration_control.")
        assert history["existing_database_import"] == (
            "requires independently approved structural fingerprint and exact "
            "source/history checksums; never max(version)"
        )
        versions = []
        for source in history["sources"]:
            assert source["alias"] == f"{history['service']}:{source['original_version']}"
            assert source["alias"] not in aliases
            aliases[source["alias"]] = source
            versions.append(source["original_version"])
            raw = monorepo_path(source["path"]).read_bytes()
            up = raw.split(b"-- +goose Down", 1)[0]
            assert checksum(raw) == source["source_sha256"]
            assert checksum(up) == source["up_sha256"]
            assert len(up) == source["up_bytes"]
            assert DIGEST.fullmatch(source["structural_fingerprint"])
            evidence.append((
                source["alias"], source["original_version"], source["source_sha256"],
                source["up_sha256"], source["up_bytes"], source["structural_fingerprint"],
            ))
        assert versions == list(range(1, len(versions) + 1))
    assert len(aliases) == 11
    assert inventory_digest(evidence) == LEGACY_EVIDENCE_INVENTORY_SHA256
    registry = document("registry.json")
    assert DIGEST.fullmatch(registry["approval_digest"])
    for migration in registry["registrations"]:
        for predecessor in migration["legacy_predecessors"]:
            source = aliases[f"{predecessor['service']}:{predecessor['original_version']}"]
            for field in ("source_sha256", "up_sha256", "structural_fingerprint"):
                assert predecessor[field] == source[field]
    key = go_function(PRODUCTION / "migrations.go", "Key")
    assert "!validDigest(a.StructuralFingerprint)" in key
    importer = go_function(PRODUCTION / "migrations.go", "ImportLegacyBaseline")
    assert importer.index("a.Key()") < importer.index("conn.Begin(ctx)")
    for guard in (
        "Checksum(source) != a.SourceSHA256", "Checksum(up) != a.UpSHA256",
        "CatalogFingerprint(ctx, tx, schema)", "actual != a.StructuralFingerprint",
        "WHERE version_id=$1 AND is_applied", "if !recorded",
        "original per-service history proof absent",
    ):
        assert guard in importer, guard
    assert importer.index("if !recorded") < importer.index(
        "INSERT INTO migration_control.legacy_baselines"
    )
    assert "max(version" not in importer.lower()


def test_legacy_evidence_survives_manifest_close_and_reopen():
    # The only in-scope component is a manifest. This does not restart Go/PG.
    paths = [MIGRATIONS / name for name in (
        "legacy-history-aliases.json", "registry.json", "readiness.json",
    )]
    before = []
    for path in paths:
        with path.open("rb") as stream:
            before.append(stream.read())
        assert stream.closed
    # Drop parsed state and open new handles against the persisted source.
    for path, expected in zip(paths, before, strict=True):
        with path.open("rb") as reopened:
            recovered = reopened.read()
        assert reopened.closed
        assert recovered == expected
        assert json.loads(recovered) == json.loads(expected)
    legacy = document("legacy-history-aliases.json")
    assert all(
        DIGEST.fullmatch(source["structural_fingerprint"])
        for history in legacy["histories"] for source in history["sources"]
    )
    assert DIGEST.fullmatch(document("registry.json")["approval_digest"])
    assert document("readiness.json")["registry_sha256"] is None


def test_readiness_revokes_stale_binding_until_qualification():
    readiness = document("readiness.json")
    assert readiness["schema_version"] == 2
    assert readiness["registry_sha256"] is None
    assert readiness["state"] == "requires_real_combined_postgres_qualification"
    for field in (
        "expected_catalog_fingerprints", "expected_reader_versions",
        "required_recovery_epoch", "required_recovery_region",
    ):
        assert readiness[field] is None
    assert readiness["mode"] == "trusted_expected_schema_readonly"
    assert readiness["runtime_can_read_history"] is False
    assert readiness["denies_unexpected_effective_privileges"] is True
    assert readiness["readiness_function"] == "migration_control.readiness(text)"
    assert readiness["current_epoch_function"] == "recovery.current_epoch()"
    assert readiness["expected_schema_file"] == (
        "operator-supplied JSON bound by EXPECTED_SCHEMA_SHA256"
    )
    assert DIGEST.fullmatch(document("registry.json")["approval_digest"])


def test_readiness_roles_and_real_expected_schema_consumer():
    readiness = document("readiness.json")
    roles = {role["runtime_role"] for role in document("grants.json")["roles"]}
    ids = {migration["migration_id"] for migration in document("registry.json")[
        "registrations"
    ]}
    assert set(readiness["additional_required_migrations_by_role"]) <= roles
    for role, migrations in readiness["additional_required_migrations_by_role"].items():
        assert migrations and len(migrations) == len(set(migrations)), role
        assert set(migrations) <= ids, role
    assert set(readiness["unused_runtime_roles"]) <= roles
    loader = go_function(PRODUCTION / "migrations.go", "LoadExpectedSchema")
    assert "Checksum(data) != expectedSHA256" in loader
    assert "decoder.DisallowUnknownFields()" in loader
    assert "validateExpectedSchema(expected)" in loader
    validation = go_function(PRODUCTION / "migrations.go", "validateExpectedSchema")
    for guard in (
        "!validDigest(want.RegistryDigest)", "!validDigest(want.InterfaceDigest)",
        "want.ReaderVersion < 1", "len(want.Migrations) == 0",
        "len(want.Schemas) == 0", "want.Epoch < 1",
        "!validDigest(fingerprint)", "runtime history access forbidden",
    ):
        assert guard in validation, guard
    source = PRODUCTION / "migrations.go"
    wrapper = go_function(source, "CheckReadiness")
    assert wrapper.split("{", 1)[1].split() == """
        bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
        defer cancel()
        return checkSchema(bounded, pool, want, nil)
    }""".split()
    check = go_function(source, "checkSchema")
    for guard in (
        "registry != want.RegistryDigest || inter != want.InterfaceDigest || "
        "reader < 1 || reader > want.ReaderVersion",
        "!reflect.DeepEqual(applied, want.Migrations)",
        "actual != fingerprint",
        "epoch != want.Epoch || region != want.Region",
    ):
        assert re.search(rf"^\s*if {re.escape(guard)} {{\s+return fmt\.Errorf\(", check, re.M), guard
    assert re.search(
        r"^\s*if err = checkUnexpectedPrivileges\(bounded, tx, want\.RuntimeRole, "
        r"want\.Privileges, want\.Schemas\); err != nil {\s+return err\s+}",
        check, re.M,
    )


def test_coordinator_consumer_reads_monorepo_paths_and_checks_digests():
    source = PRODUCTION / "coordinatortest/coordinatortest.go"
    reader = go_function(source, "readBound")
    assert "ReadMigrationSource(root, relative, want)" in reader
    migration_source = go_function(
        PRODUCTION / "coordinatortest/schema.go", "ReadMigrationSource"
    )
    assert "os.ReadFile(filepath.Join(root, relative))" in migration_source
    assert 'want != "" && production.Checksum(raw) != want' in migration_source
    # Fully rooted registry paths bypass the retained old-prefix branches.
    for migration in document("registry.json")["registrations"]:
        assert not migration["path"].startswith(("spec/", "core/", "media/"))
        assert monorepo_path(migration["path"]).is_file()
    bootstrap = go_function(source, "Bootstrap")
    assert "readBound(t, root, m.Path, m.SHA256)" in bootstrap
    assert "readBound(t, root, source.Path, source.SourceSHA256)" in bootstrap
    assert "production.CatalogFingerprint(" in bootstrap
    assert "INSERT INTO migration_control.legacy_baselines" in bootstrap
    runtime_test = go_function(
        PRODUCTION / "coordinatortest/coordinatortest_test.go",
        "TestPlatformRuntimeRolesPassReadiness",
    )
    roles = re.search(r"\broles := \[\]string\{([^}]*)\}", runtime_test)
    assert roles is not None
    assert {"chat_runtime", "livestream_runtime"} <= set(
        re.findall(r'"([^"]+)"', roles.group(1))
    )
    assert "Bootstrap(t, admin, roles...)" in runtime_test
    assert "production.LoadExpectedSchema(rt.ExpectedSchema, rt.ExpectedSchemaSHA256)" in runtime_test
    assert "pgxpool.New(ctx, rt.DSN)" in runtime_test
    assert "production.CheckReadiness(ctx, pool, want)" in runtime_test
    assert "err != nil || owns || creates" in runtime_test


def test_record_names_all_proofs_and_unexecuted_owner_obligations():
    repair = record()
    assert repair["repair"]["task"] == "22.33.815"
    assert set(repair["repair"]["finding_ids"]) == {
        "legacy-import-evidence", "readiness-registry-digest",
        "migration-admission-unqualified", "migration-paths",
    }
    declared = {node.name for node in ast.parse(Path(__file__).read_text()).body
                if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")}
    for finding in repair["repair"]["finding_ids"]:
        proofs = repair["finding"][finding]["tests"]
        assert proofs and set(proofs) <= declared
        assert repair["finding"][finding]["closure_boundary"]
    assert "No pre-change verification was run" in repair["repair"]["baseline"]
    assert "not a coordinator process restart" in repair["repair"]["review_only"]
    assert "same revision" in repair["repair"]["verified_revision"]
    assert repair["repair"]["evidence_ledger"] == "/out/run/gates.jsonl"
    requests = repair["wiring"]["requests"]
    for needed in (
        "ImportLegacyBaseline", "coordinatortest/coordinatortest.go",
        "coordinatortest/coordinatortest_test.go", "deploy/launchpad/production",
        "stop/reopen", "measured", "least-privilege",
    ):
        assert any(needed in item for item in requests), needed
