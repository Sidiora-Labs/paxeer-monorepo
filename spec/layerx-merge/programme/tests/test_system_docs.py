import json
from pathlib import Path
import runpy
import subprocess


ROOT = Path(__file__).resolve().parents[4]
GENERATOR = ROOT / "tools/docs/gen/gen_system_docs.py"


def test_system_docs_are_current() -> None:
    result = subprocess.run(
        ["bash", "tools/docs/gen-system-docs.sh", "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "docs/system is current" in result.stdout


def test_precompile_summary_lists_venues() -> None:
    generator = runpy.run_path(str(GENERATOR))
    filename, document = generator["gen_precompiles"]()
    assert filename == "precompiles.md"
    summary = document.split("\n## Summary\n\n", 1)[1].split("\n## ", 1)[0]
    rows = [
        [cell.strip() for cell in line.strip("|").split("|")]
        for line in summary.splitlines()
        if line.startswith("| ")
    ]
    assert rows[0] == ["Precompile", "ABI", "Destination", "Functions", "Availability / selection"]
    rows = rows[2:]
    for row in rows:
        source = row[1].split("]")[0].strip("[`")
        assert row[1] == f"[`{source}`](../../{source.split(':')[0]})"
        row[1] = source

    # The reviewed table leaves these ABI files to other parts of the page.
    separate = {"lease", "pull", "abi_v2", "share-solidity"}
    for name, files in (
        ("perps", {"abi": "`0x%040x`" % 0x1015}),
        ("pricefeed", {"abi": "`0x%040x`" % 0x1020}),
        ("spot", {
            "pecor": "`0x%040x`" % 0x1021,
            "orders": "`0x%040x`" % 0x1022,
            "stoporders": "`0x%040x`" % 0x1023,
            "quoter": "`0x%040x`" % 0x1024,
            "vault": "`0x%040x`" % 0x1025,
            "share": "Dynamic native ERC20 pointer",
        }),
    ):
        directory = ROOT / "precompiles" / name / "abi"
        stems = {path.stem for path in directory.glob("*.json")}
        assert stems - separate == set(files), name
        venue = [row for row in rows if row[0] == name]
        assert sorted(row[1] for row in venue) == sorted(
            f"precompiles/{name}/abi/{stem}.json" for stem in files
        ), name
        for _, source, destination, count, status in venue:
            assert destination == files[Path(source).stem], source
            assert status, source
            entries = json.loads((ROOT / source).read_text(encoding="utf-8"))
            assert int(count) == sum(entry["type"] == "function" for entry in entries), source

    agents = [row for row in rows if row[0].startswith("layerxagent/")]
    assert {row[0] for row in agents} == {
        f"layerxagent/{name}"
        for name in (
            "clearing",
            "eip712",
            "oracle",
            "orob",
            "pofq",
            "scheduler",
            "streams",
            "teeattestor",
        )
    }
    for row in agents:
        package = row[0].split("/")[1]
        assert row[1] == f"precompiles/{row[0]}/{package}.go:abiJSON"

    legacy = [row for row in rows if row[0] == "layerxexchange"]
    assert len(legacy) == 1
    assert legacy[0][1] == "precompiles/layerxexchange/abi.json"
