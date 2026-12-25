"""Offline documentation/source contracts for audit 22.30.140.

This gate executes no JavaScript toolchain or network operations. Runtime and
TypeScript compilation claims are explicitly excluded in the repair record.
"""

import ast
import json
from pathlib import Path
import re
import tomllib
from urllib.parse import unquote, urlsplit

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[3]
SDK = ROOT / "sdk/js"
README = (SDK / "README.md").read_text(encoding="utf-8")
CONTRACT = (ROOT / "contracts/sdk-js.md").read_text(encoding="utf-8")
MANIFEST = json.loads((SDK / "package.json").read_text(encoding="utf-8"))
RECORD = tomllib.loads((ROOT / "spec/layerx-merge/programme/records/tools/qualification/audit_repairs/repair_22_33_372.kvx").read_text())


def source(path):
    return (ROOT / path).read_text(encoding="utf-8")


def section(text, heading, level=2):
    marker = f"{'#' * level} {heading}\n"
    assert text.count(marker) == 1, heading
    body = text.split(marker, 1)[1]
    boundary = re.search(rf"\n#{{1,{level}}} ", body)
    return body[:boundary.start()] if boundary else body


def check_links(page, text):
    links = re.findall(r"\[[^\]]+\]\(([^)]+)\)", text)
    assert links, page
    resolved = set()
    for link in links:
        url = urlsplit(link)
        assert not url.scheme and not url.netloc, link
        target = (page.parent / unquote(url.path)).resolve() if url.path else page
        assert target.is_relative_to(ROOT), link
        assert target.exists(), link
        if url.fragment:
            headings = re.findall(r"^#{1,6} (.+)$", target.read_text(), re.M)
            anchors = {
                re.sub(r"\s", "-", re.sub(r"[^\w\s-]", "", title.lower()))
                for title in headings
            }
            assert url.fragment in anchors, link
        resolved.add(target.relative_to(ROOT).as_posix())
    return resolved


def require_distribution():
    if not (SDK / "dist").is_dir():
        pytest.skip("missing tool @sidioralabs/pax-cosmos@1.0.6-pax.1 distribution; exact command: npm install @sidioralabs/pax-cosmos@1.0.6-pax.1")


def examples():
    blocks = re.findall(r"^```typescript\n(.*?)^```", README, re.M | re.S)
    assert len(blocks) == 1
    return blocks


def test_registry_contract_pages_missing_links_resolve():
    package = section(CONTRACT, "Package")
    local = "\n".join(
        match.group(0)
        for match in re.finditer(r"\[[^\]]+\]\(([^)]+)\)", package)
        if not urlsplit(match.group(1)).scheme and not urlsplit(match.group(1)).netloc
    )
    paths = check_links(ROOT / "contracts/sdk-js.md", local)
    assert {
        "sdk/js/package.json",
    } <= paths
    assert "authoritative manifest" in package


def test_registry_contract_pages_missing_bridge_and_explorer_sources():
    bridge = ROOT / "contracts/bridge/README.md"
    contracts = section(bridge.read_text(), "Interface contracts")
    paths = check_links(bridge, contracts.replace("../../sdk/js/README.md#package", "../../sdk/js/README.md"))
    assert {
        "modules/layerxbridge/ATTESTATION.md",
        "contracts/bridge/ATTESTATION-SOLANA.md",
        "contracts/bridge/vectors/solana_test.go",
        "services/bridge/deploy/checklist.sh",
        "sdk/js/README.md",
        "apps/explorer/public/openapi.yaml",
        "apps/explorer/lib/socket/types.ts",
    } <= paths
    assert "attestation, destination policy and nullifier checks" in contracts
    assert "durable obligations" in contracts
    http = source("apps/explorer/public/openapi.yaml")
    assert http.startswith("# Generated through services/explorer/swagger.yaml; stored here for frontend container packaging.\n")
    document = yaml.safe_load(http)
    assert document["openapi"] == "3.0.3"
    assert (ROOT / "services/explorer/swagger.yaml").resolve() == (ROOT / "apps/explorer/public/openapi.yaml").resolve()
    assert "GET /api/v2/openapi" in http
    assert "paths:\n" in http and "responses:" in http
    # a4ab550e6a moved frozen anchors and receipts to the archive controller.
    for route, action in (
        ("/api/v2/paxeer-x/archive/anchors", "anchors"),
        ("/api/v2/paxeer-x/archive/receipts", "receipts"),
        ("/api/v2/paxeer-x/archive/receipts/{id}", "receipt"),
    ):
        operation = document["paths"][route]["get"]
        assert operation["operationId"] == f"V2_PaxeerX_ArchiveController_{action}"
        assert operation["x-controller"] == f"BlockScoutWeb.V2.PaxeerX.ArchiveController.{action}"
        assert "application/json" in operation["responses"]["200"]["content"]
    endpoint = source(
        "services/explorer/backend/apps/block_scout_web/lib/block_scout_web/endpoint.ex"
    )
    for route in ("/socket", "/socket/v2"):
        assert f'socket("{route}",' in endpoint
    payloads = source("apps/explorer/lib/socket/types.ts")
    assert "export namespace SocketMessage" in payloads
    assert "SocketMessageParamsGeneric<'new_block', NewBlockSocketResponse>" in payloads
    lifecycle = source("apps/explorer/lib/socket/useSocketChannel.tsx")
    for operation in ("ch.join()", ".receive('ok'", ".receive('error'", "ch.leave()"):
        assert operation in lifecycle


def test_registry_sdk_package_exports_and_typesversions():
    exports = MANIFEST["exports"]
    assert set(exports) == {"./types/*", "./rest", "./encoding"}
    package = section(CONTRACT, "Package")
    for key, conditions in exports.items():
        public = "@sidioralabs/pax-cosmos/types/<module>" if key == "./types/*" else f"@sidioralabs/pax-cosmos/{key[2:]}"
        assert f"`{public}`" in package
        for condition, tree, suffix in (
            ("import", "esm", ".js"),
            ("require", "cjs", ".js"),
            ("types", "types", ".d.ts"),
        ):
            assert conditions[condition] == f"./dist/{tree}/{key[2:]}/index{suffix}"
    assert MANIFEST["typesVersions"] == {
        "*": {
            "types/*": ["dist/types/types/*/index.d.ts"],
            "rest": ["dist/types/rest/index.d.ts"],
            "encoding": ["dist/types/encoding/index.d.ts"],
        }
    }
    for key, conditions in exports.items():
        assert set(conditions) == {"import", "require", "types"}
        for condition, tree, suffix in (
            ("import", "esm", ".js"),
            ("require", "cjs", ".js"),
            ("types", "types", ".d.ts"),
        ):
            expected = f"./dist/{tree}/{key[2:]}/index{suffix}"
            assert conditions[condition] == expected
        require_distribution()
        declarations = list(SDK.glob(conditions["types"]))
        assert declarations, key
        for declaration in declarations:
            relative = declaration.relative_to(SDK / "dist/types")
            for tree in ("esm", "cjs"):
                runtime = SDK / "dist" / tree / str(relative).replace(".d.ts", ".js")
                assert runtime.is_file(), runtime


def test_registry_sdk_package_retired_root_and_vendor_metadata():
    assert MANIFEST["name"] == "@sidioralabs/pax-cosmos"
    assert "main" not in MANIFEST and "module" not in MANIFEST
    assert "." not in MANIFEST["exports"]
    assert not (SDK / "VENDOR.kvx").exists()
    contract = section(CONTRACT, "Package")
    assert "no package-root export" in contract
    assert MANIFEST["typesVersions"]
    for row in (
        "14.cfg-sdkjs-package-main",
        "14.cfg-sdkjs-package-module",
        "14.cfg-sdkjs-package-exports-types",
        "14.cfg-sdkjs-vendor-ref",
        "14.cfg-sdkjs-vendor-sha",
        "14.cfg-sdkjs-vendor-url",
    ):
        matches = [request for request in RECORD["wiring"].values() if row in request]
        assert len(matches) == 1, row
        assert "spec/layerx-merge/interfaces.kvx: domain 14" in matches[0]
        assert "sdk/js/README.md#" in matches[0]


def test_sdk_examples_codec_and_registry_match_production():
    block = examples()[0]
    for expression in (
        "import { Encoder } from '@sidioralabs/pax-cosmos/encoding'",
        "import type { MsgSend } from '@sidioralabs/pax-cosmos/types/cosmos/bank/v1beta1'",
        "function prepare(",
        "from_address, to_address",
        "amount: [{ denom: 'upax', amount: '1' }]",
    ):
        assert expression in block
    assert not re.search(r"(?<![\w.])MsgSend\.\$type", README)
    require_distribution()
    for tree in ("cjs", "esm"):
        namespace = source(f"sdk/js/dist/{tree}/encoding/index.js")
        assert "cosmos: { bank: { v1beta1:" in namespace
        tx = source(f"sdk/js/dist/{tree}/encoding/cosmos/bank/v1beta1/tx.js")
        assert '$type: "cosmos.bank.v1beta1.MsgSend"' in tx
        assert '"/cosmos.bank.v1beta1.MsgSend"' in tx
        for field in ("from_address", "to_address", "amount"):
            assert f"message.{field}" in tx
        registry = source(f"sdk/js/dist/{tree}/encoding/registry.js")
        assert "cosmos/bank/v1beta1/tx" in registry
        assert "paxProtoRegistry" in registry
    declaration = source("sdk/js/dist/types/encoding/cosmos/bank/v1beta1/tx.d.ts")
    assert 'MsgSend: MessageFns<MsgSend, "cosmos.bank.v1beta1.MsgSend">' in declaration
    assert "The package does not supply a wallet, select a network, sign\na message or broadcast automatically." in CONTRACT


def test_sdk_examples_signing_uses_explicit_cosmos_identity_and_denoms():
    assert "EVM chain ID is `125` (`0x7d`)" in CONTRACT
    assert "Cosmos signing chain ID" in README
    assert "pathPrefix" in README and "signal" in README
    assert "arctic" not in README.lower()


def test_sdk_examples_rest_transport_matches_production():
    configuration = CONTRACT
    assert "Query calls accept a request and transport" in configuration
    assert "pathPrefix" in configuration and "signal" in README
    require_distribution()
    for tree in ("cjs", "esm"):
        query = source(f"sdk/js/dist/{tree}/rest/cosmos/bank/v1beta1/query.js")
        assert "AllBalances" in query
        assert "/cosmos/bank/v1beta1/balances/{address}" in query
        transport = source(f"sdk/js/dist/{tree}/rest/transport.js")
        for expression in (
            "const response = await fetch(url.href, { method: \"GET\", signal });",
            "return response.json();",
            "if (!response.ok)",
            "throw new Error(\"REST HTTP \" + response.status);",
        ):
            assert expression in transport
    assert "Configure `pathPrefix` with the operator's Cosmos REST origin" in configuration


def test_sdk_examples_dependency_version_and_compiler_contract():
    versions = {
        MANIFEST["dependencies"][package]
        for package in ("@cosmjs/proto-signing", "@cosmjs/stargate")
    }
    assert len(versions) == 1
    version = versions.pop()
    assert f"CosmJS proto-signing and\nStargate `{version}`" in CONTRACT
    assert "^0.32.4" not in CONTRACT
    compiler = source("sdk/js/test/readme-examples.test.cjs")
    for expression in (
        'require("typescript")',
        "readme.matchAll(",
        "for (const [index, example] of examples.entries())",
        "strict: true",
        "noEmit: true",
        "ts.ModuleKind.ESNext",
        "ts.ModuleResolutionKind.Bundler",
        "ts.createCompilerHost(options)",
        "ts.createProgram([fileName], options, host)",
        "ts.getPreEmitDiagnostics(program)",
        "diagnostics.length,\n\t\t\t0,",
        "function readme_examples_compile_against_public_package()",
        "test(readme_examples_compile_against_public_package);",
    ):
        assert expression in compiler
    assert MANIFEST["scripts"]["test"] == "npm run build && node --test --test-concurrency=2 test/*.test.cjs"
    assert "TypeScript" in RECORD["repair"]["review_only"]
    assert "SDK CI" in RECORD["wiring"]["example_compilation"]


def test_repair_record_maps_every_finding_to_executed_tests():
    assert RECORD["repair"]["task"] == "22.33.372"
    assert RECORD["repair"]["audit"] == "22.30.140"
    assert RECORD["repair"]["requirement"] == "22998.1"
    assert set(RECORD["finding"]) == {
        "registry-contract-pages-missing", "sdk-examples", "registry-sdk-package"
    }
    functions = {
        node.name for node in ast.parse(Path(__file__).read_text()).body
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")
    }
    for finding in RECORD["finding"].values():
        assert finding["tests"] and set(finding["tests"]) <= functions
        assert (ROOT / finding["file"]).is_file()
        assert finding["resolution"]
    assert RECORD["repair"]["evidence_ledger"] == "/out/run/gates.jsonl"
    assert "No unchanged-tree verification was run" in RECORD["repair"]["baseline"]
    assert "do not execute JavaScript" in RECORD["repair"]["review_only"]
    assert "domain 14" in RECORD["wiring"]["explorer_schemas"]
    assert "domain 17" in RECORD["wiring"]["bridge_contracts"]
