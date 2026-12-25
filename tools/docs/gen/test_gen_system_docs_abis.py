import json
import re
import subprocess
import sys
from pathlib import Path


def test_generator_lists_nested_and_embedded_abis(tmp_path):
    generator = Path(__file__).with_name("gen_system_docs.py")
    root = generator.resolve().parents[3]
    preserved_path = root / "docs/system/precompiles.md"
    preserved = preserved_path.read_bytes()
    subprocess.run(
        [sys.executable, str(generator), str(tmp_path)],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    )
    text = (tmp_path / "precompiles.md").read_text(encoding="utf-8")
    assert text.startswith("# Precompile ABIs\n\nPaxeer uses EVM chain id ")
    assert "## Availability and upgrades" in text
    assert "## Selecting an ABI and destination" in text
    rpc = (tmp_path / "rpc.md").read_text(encoding="utf-8")
    assert "| `px_getAccount` | HTTP, WS | pxAccountAPI | `rpc/px_account.go` |" in rpc
    assert "| `pax_sequencerReceipt` | HTTP, WS | SequencerReceiptAPI | `rpc/sequencer_receipt.go` |" in rpc
    summary = text.split("\n## Summary\n\n", 1)[1].split("\n## ", 1)[0]
    rows = {}
    for line in summary.splitlines()[2:]:
        name, link, addresses, count, status = (value.strip() for value in line.strip("|").split("|"))
        source = link.split("]")[0][1:]
        target = source.strip("`").split(":")[0]
        assert link == f"[{source}](../../{target})"
        assert status
        assert source not in rows, f"duplicate ABI row: {source}"
        rows[source] = (name, addresses, int(count))

    for name, filename, addresses in (
        ("perps", "abi/abi.json", "`0x0000000000000000000000000000000000001015`"),
        ("pricefeed", "abi/abi.json", "`0x0000000000000000000000000000000000001020`"),
        ("spot", "abi/pecor.json", "`0x0000000000000000000000000000000000001021`"),
        ("spot", "abi/orders.json", "`0x0000000000000000000000000000000000001022`"),
        ("spot", "abi/stoporders.json", "`0x0000000000000000000000000000000000001023`"),
        ("spot", "abi/quoter.json", "`0x0000000000000000000000000000000000001024`"),
        ("spot", "abi/vault.json", "`0x0000000000000000000000000000000000001025`"),
        ("spot", "abi/share.json", "Dynamic native ERC20 pointer"),
        ("layerxexchange", "abi.json", "`0x0000000000000000000000000000000000001015`"),
        ("addr", "abi.json", "`0x0000000000000000000000000000000000001004`"),
    ):
        source = f"precompiles/{name}/{filename}"
        entries = json.loads((root / source).read_text(encoding="utf-8"))
        functions = [entry for entry in entries if entry.get("type") == "function"]
        assert functions, source
        assert rows[f"`{source}`"] == (name, addresses, len(functions))
        section = text.split(f"\n## {name} (`{Path(filename).name}`)\n\n", 1)[1].split("\n## ", 1)[0]
        assert f"Destination: {addresses}.\n" in section
        for entry in entries:
            if entry.get("type") in ("function", "event", "error"):
                assert f"- `{entry['name']}(" in section

    for name, address, method in (
        ("orob", 0x0901, "resolveOffset"),
        ("clearing", 0x0902, "computeClearing"),
        ("oracle", 0x0903, "aggregate"),
        ("pofq", 0x0904, "scoreBatch"),
        ("scheduler", 0x0905, "schedule"),
        ("streams", 0x0906, "open"),
        ("teeattestor", 0x0907, "verify"),
        ("eip712", 0x0908, "domainSeparator"),
    ):
        source = f"precompiles/layerxagent/{name}/{name}.go"
        raw = re.search(r"\babiJSON\s*=\s*`([^`]*)`", (root / source).read_text(encoding="utf-8"))
        assert raw is not None, source
        entries = json.loads(raw.group(1))
        count = sum(entry.get("type") == "function" for entry in entries)
        assert count > 0
        assert rows[f"`{source}:abiJSON`"] == (f"layerxagent/{name}", f"`0x{address:040x}`", count)
        section = text.split(f"\n## layerxagent/{name} (`abiJSON`)\n\n", 1)[1].split("\n## ", 1)[0]
        assert f"Destination: `0x{address:040x}`.\n" in section
        assert f"- `{method}(" in section
        for entry in entries:
            if entry.get("type") in ("function", "event", "error"):
                assert f"- `{entry['name']}(" in section

    assert (
        "- `resolveOffset(int256 oraclePrice, int16 offsetBps) returns (int256 absolutePrice)` `pure`"
        in text
    )
    assert (
        "- `computeClearing(int256 oraclePrice, (int16 offsetBps, uint128 size)[] buyOrders, "
        "(int16 offsetBps, uint128 size)[] sellOrders) returns (int16 clearingOffsetBps, "
        "int256 clearingPrice, uint256 matchedVolume)` `pure`"
        in text
    )
    assert (
        "- `LayerXBound(address indexed evm, bytes32 indexed didPublicKey, uint64 nonce)`"
        in text
    )
    expected_sources = {
        f"`{path.relative_to(root).as_posix()}`"
        for pattern in ("*/*abi*.json", "*/abi/*.json")
        for path in (root / "precompiles").glob(pattern)
    }
    expected_sources.update(
        f"`{path.relative_to(root).as_posix()}:abiJSON`"
        for path in (root / "precompiles/layerxagent").glob("*/*.go")
        if not path.name.endswith("_test.go")
        and re.search(r"\babiJSON\s*=\s*`", path.read_text(encoding="utf-8"))
    )
    separate = {
        f"`precompiles/{path}`" for path in (
            "launchpad/abi/ChainLaunch.json", "perps/abi/lease.json", "perps/abi/pull.json",
            "spot/abi/share-solidity.json", "pmmmath/abi/abi.json", "pricefeed/abi/abi_v2.json",
        )
    }
    assert separate <= expected_sources
    assert set(rows) == expected_sources - separate
    assert "`integrate`, `solveTrade`, `solveTarget` and\n`quoteSwap`" in text
    assert "Pricefeed v2 adds `getRound` and `getRounds`" in text
    assert not any("/legacy/" in source or "/testdata/" in source for source in rows)
    assert preserved_path.read_bytes() == preserved
