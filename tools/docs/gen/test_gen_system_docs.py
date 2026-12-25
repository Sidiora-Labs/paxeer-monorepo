import importlib.util
import json
from pathlib import Path


def test_precompiles_lists_nested_abi_dirs():
    generator_path = Path(__file__).with_name("gen_system_docs.py")
    spec = importlib.util.spec_from_file_location("gen_system_docs", generator_path)
    assert spec is not None
    assert spec.loader is not None
    generator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)

    filename, text = generator.gen_precompiles()

    assert filename == "precompiles.md"
    assert text.startswith("# Precompile ABIs\n\nPaxeer uses EVM chain id ")
    assert "## Availability and upgrades" in text
    assert "## Selecting an ABI and destination" in text
    summary = text.split("\n## Summary\n\n", 1)[1].split("\n## ", 1)[0]
    preserved = (generator.ROOT / "docs/system" / filename).read_text(encoding="utf-8")
    assert preserved.startswith("# Precompile ABIs\n\nPaxeer uses EVM chain id ")
    # The reviewed inventory predates this event. Check the entire page
    # including the one new declaration, whether or not it has been refreshed.
    event = "- `OrderTriggerRejected(uint256 indexed orderId, uint8 orderType)`\n"
    assert text.count(event) == 1
    assert text.replace(event, "") == preserved.replace(event, "")
    assert summary == preserved.split("\n## Summary\n\n", 1)[1].split("\n## ", 1)[0]
    for name, source, address in (
        (
            "perps",
            "precompiles/perps/abi/abi.json",
            "0x0000000000000000000000000000000000001015",
        ),
        (
            "pricefeed",
            "precompiles/pricefeed/abi/abi.json",
            "0x0000000000000000000000000000000000001020",
        ),
        (
            "addr",
            "precompiles/addr/abi.json",
            "0x0000000000000000000000000000000000001004",
        ),
    ):
        entries = json.loads((generator.ROOT / source).read_text(encoding="utf-8"))
        count = sum(entry.get("type") == "function" for entry in entries)
        assert count > 0
        assert (
            f"| {name} | [`{source}`](../../{source}) | `{address}` | {count} |"
            in summary
        )
        section = text.split(f"\n## {name} (`abi.json`)\n\n", 1)[1].split(
            "\n## ", 1
        )[0]
        assert f"Source: [`{source}`](../../{source}).\n" in section
        assert f"Destination: `{address}`.\n" in section
        for entry in entries:
            if entry.get("type") in ("function", "event", "error"):
                assert f"- `{generator.abi_signature(entry)}`" in section


def planted(tmp_path, monkeypatch, page, source, old, new, expected):
    """Overlay a changed copy of one input. All other sources remain real."""
    path = Path(__file__).with_name("gen_system_docs.py")
    spec = importlib.util.spec_from_file_location("gen_system_docs", path)
    generator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)
    render = getattr(generator, "gen_" + page)
    original = render()[1]
    source = generator.ROOT / source
    read = generator.read
    copy = tmp_path / source.name
    text = read(source)
    assert old in text
    copy.write_text(text.replace(old, new, 1), encoding="utf-8")
    monkeypatch.setattr(generator, "read", lambda f: read(copy if f == source else f))
    changed = render()[1]
    assert changed != original
    assert expected in changed and expected not in original


def test_chain_parameter(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "chain_modules", "modules/layerxagent/types/tx.pb.go",
            'json:"max_jobs_per_creator', 'json:"test_limit', '| `test_limit` | `uint64` |')


def test_chain_message(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "chain_modules", "modules/layerxagent/types/tx.pb.go",
            'type MsgUpdateParams struct', 'type MsgTestChange struct', '- `MsgTestChange`')


def test_kernel_id(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "kernel_modules", "include/layerx/lxp_module.h",
            "LXP_MODULE_ASSET = 1,", "LXP_MODULE_ASSET = 91,", "| 91 | asset |")


def test_index_title(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "index", "tools/docs/gen/pages/INDEX.md",
            "system reference", "test reference", "Network test reference")


def test_governance_type(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "governance", "modules/mint/types/gov.go",
            '"UpdateMinter"', '"TestMinter"', '| `TestMinter` |')


def test_cli_variant(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "cli", "tools/platform/cli/src/main.rs",
            "MigrateLegacy { name:", "ImportLegacy { name:", "layerx key import-legacy")


def test_sdk_declaration(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "sdk", "services/agent/sdk/typescript/src/account-derivation.ts",
            "export const LAYERX_COIN_TYPE", "export const TEST_COIN_TYPE", "| `TEST_COIN_TYPE` | const |")


def test_rpc_method(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "rpc", "rpc/echo.go",
            "func (a *EchoAPI) Echo(", "func (a *EchoAPI) EchoTest(",
            "| `echo_echoTest` | HTTP, WS | EchoAPI | `rpc/echo.go` |")


def test_precompile_function(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "precompiles", "precompiles/addr/abi.json",
            '"name": "associatePubKey"', '"name": "testAssociate"',
            "- `testAssociate(string pubKeyHex) returns (string paxAddr, address evmAddr)` `nonpayable`")


def test_explorer_route(tmp_path, monkeypatch):
    planted(tmp_path, monkeypatch, "routes", "services/platform/hosted/gateway/src/explorer_proxy.rs",
            'path: "/api/v2/search",', 'path: "/api/v2/search-test",',
            "| GET | `/api/v2/search-test` | Explorer origin/header checks |")
