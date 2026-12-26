"""Generate the local ABI union from the node's versioned signature registry.

Run without arguments to regenerate both tables; --check checks both without writes.
--stdout emits only the signature service table.
The historical snapshot is the table served at audit 22.30.135.
"""

import argparse
import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = next(parent for parent in HERE.parents if (parent / "node/app.go").is_file())
BACKEND = ROOT / "services/explorer/backend/apps/explorer/lib/explorer/chain/precompiles.json"

LABELS = {
    "xweb": "XWeb", "addr": "Address", "gov": "Governance", "json": "JSON", "ibc": "IBC",
    "pointerview": "Pointer View", "p256Verify": "P256 Verify", "perps": "Exchange",
    "pricefeed": "Price Feed", "pmmmath": "PMM Math", "feeToken": "Fee Token",
    "orob": "OROB", "pofq": "POFQ", "tee attestor": "TEE Attestor", "eip712": "EIP712",
    "spot_pecor": "Spot", "spot_stoporders": "Spot Stop Orders",
}


def address_constant(package, symbol):
    values = [
        value
        for source in sorted((ROOT / package).glob("*.go"))
        if not source.name.endswith("_test.go")
        for value in re.findall(r'(?m)^\s*(?:const\s+)?' + re.escape(symbol) + r'\s*=\s*(\S+)', source.read_text())
    ]
    if len(values) != 1:
        raise ValueError(f"missing or ambiguous address: {package}.{symbol}")
    value = values[0]
    if value.startswith("types."):
        return address_constant(f"modules/{Path(package).name}/types", value[6:])
    if not re.fullmatch(r'"0x[0-9a-fA-F]{40}"', value):
        raise ValueError(f"unsupported address: {value}")
    return value.strip('"').lower()


def input_abi(item):
    result = {"name": item.get("name", ""), "type": item["type"]}
    for key in ("inputs", "components"):
        if key in item:
            result[key] = [input_abi(arg) for arg in item[key]]
    if "indexed" in item:
        result["indexed"] = item["indexed"]
    return result


def generate():
    setup = (ROOT / "precompiles/setup.go").read_text()
    registry = setup.split("var precompileInfoSources =", 1)[1].split("\n}", 1)[0]
    sources = re.findall(r'"([^"\n]+)":\s*\{[^\n]*?,\s*"([^"\n]+)"\}', registry)
    if not sources:
        raise ValueError("node precompileInfoSources registry is missing or changed")
    inline_registry = setup.split("var mergeAgentInfoABIs =", 1)[1].split("\n}\n", 1)[0]
    inline = dict(re.findall(r'"([^"\n]+)":\s*`([^`]+)`', inline_registry))
    merge_table = setup.split("var MergeAddressTable =", 1)[1].split("\n}", 1)[0]
    merge_addresses = {name: address for address, name in re.findall(r'HexToAddress\("([^"]+)"\),\s*"([^"]+)"', merge_table)}
    merge_names = list(merge_addresses)
    if not merge_names or not inline or not set(inline).issubset(merge_names):
        raise ValueError("node merge address/ABI registry is missing or inconsistent")

    # This registry includes the versioned v6.12.0 replacements and additions.
    # Refuse to generate if a constructor used by the version switch lacks an ABI.
    app = (ROOT / "node/app.go").read_text()
    switch = app.split("func (app *App) v6120Contracts()", 1)[1].split("\n}\n", 1)[0]
    node_sources = "\n".join(path.read_text() for path in sorted((ROOT / "node").glob("*.go")) if not path.name.endswith("_test.go"))

    def imported_packages(source):
        # Go uses the final path component as the package name when no alias is
        # present. Keep both forms so constructor checks cover either spelling.
        imports = {}
        for match in re.finditer(
            r'(?m)^\s*(?:(\w+)\s+)?"github.com/Sidiora-Labs/Paxeer-X-Network/(precompiles/[^"\n]+)"',
            source,
        ):
            alias, path = match.groups()
            imports[alias or path.rsplit("/", 1)[-1]] = path
        return imports

    imports = imported_packages(node_sources)
    setup_imports = imported_packages(setup)

    # pmmmath is served by GetPrecompileInfoE rather than the metadata map. Read
    # its name and embedded ABI path from that branch, just as registry entries
    # are read from precompileInfoSources.
    served = []
    for package_alias in re.findall(r'if name == (\w+)\.PrecompileName\s*\{', setup):
        package = setup_imports.get(package_alias)
        if not package:
            raise ValueError(f"served producer {package_alias} has no import")
        package_root = ROOT / package
        package_code = "\n".join(path.read_text() for path in package_root.glob("**/*.go"))
        name_match = re.search(r'PrecompileName\s*=\s*"([^"]+)"', package_code)
        embeds = re.findall(r'//go:embed\s+([^\s]+\.json)', package_code)
        if not name_match or len(embeds) != 1:
            raise ValueError(f"served producer {package} must expose one embedded ABI")
        abi_path = next(
            path
            for path in package_root.glob("**/*.go")
            if re.search(r'//go:embed\s+' + re.escape(embeds[0]) + r'\b', path.read_text())
        )
        served.append((name_match.group(1), str((abi_path.parent / embeds[0]).relative_to(ROOT / "precompiles"))))
    sources.extend((name, path) for name, path in served if (name, path) not in sources)
    packages = {path.split("/")[0] for _, path in sources}
    custom = setup.split("func GetCustomPrecompilesE(", 1)[1].split("\n}\n", 1)[0]
    for package in set(re.findall(r'(\w+)\.GetVersioned\(', custom)):
        if package not in packages:
            raise ValueError(f"registered producer {package} has no ABI inventory entry")
    historical = []
    for alias in re.findall(r'(\w+)\.NewPrecompile(?:WithKeeper)?\(', switch):
        package = imports[alias]
        if "/legacy/" in package:
            historical.append(package + "/abi.json")
        elif package.removeprefix("precompiles/") not in packages:
            raise ValueError(f"versioned producer {package} has no signature registry entry")
    if "spotprecompile.NewServedSet(keepers)" not in switch:
        raise ValueError("node spot version switch changed; update inventory derivation")

    addresses = {name: address.lower() for name, address in merge_addresses.items()}
    for name, alias, symbol in re.findall(r'"([^"\n]+)":\s*\{(\w+)\.(\w+),', registry):
        package = "modules/spot/types" if alias == "spottypes" else setup_imports[alias]
        addresses[name] = address_constant(package, symbol)
    addresses["pmmmath"] = address_constant("precompiles/pmmmath", "PmmMathAddress")
    contracts = {}

    def register(name, abi, status):
        address = addresses[name]
        contract = contracts.setdefault(address, {"current": [], "historical": []})
        if status != "historical":
            label = name.removeprefix("layerx").replace("_", " ").title()
            label = LABELS.get(name, label)
            if contract.setdefault("name", label) != label:
                raise ValueError(f"conflicting producers for {address}")
        target = contract["historical" if status == "historical" else "current"]
        for item in abi:
            if item["type"] in ("function", "event"):
                entry = input_abi(item)
                if entry not in target:
                    target.append(entry)

    entries = []
    inventory = []

    def add(name, origin, abi, status, producer=None):
        if not isinstance(abi, list):
            raise ValueError(f"{origin} must be an ABI array")
        if origin != "precompiles_historical.json":
            register(producer or name, abi, status)
        entries.extend(item for item in abi if item["type"] in ("function", "event", "error"))
        inventory.append({"name": name, "origin": origin, "status": status})

    for name, path in sources:
        origin = "precompiles/" + path
        status = "historical" if path == "layerxexchange/abi.json" else "versioned"
        add(name, origin, json.loads((ROOT / origin).read_text()), status)
    for name in merge_names:
        if name in inline:
            # Read the served constructor's ABI, including wrapper-added events,
            # rather than assuming the node's cold metadata has identical coverage.
            matches = []
            for package in sorted((ROOT / "precompiles/layerxagent").iterdir()):
                files = [path for path in sorted(package.glob("*.go")) if not path.name.endswith("_test.go")]
                code = "\n".join(path.read_text() for path in files)
                if merge_addresses[name].lower() in code.lower() and "RegisterMergeConstructor" in code:
                    matches.append(files)
            if len(matches) != 1:
                raise ValueError(f"no unique served merge producer for {name}")
            files = matches[0]
            code = "\n".join(path.read_text() for path in files)
            readers = set(re.findall(r'abi.JSON\(strings.NewReader\((\w+)\)\)', code))
            found = set()
            for path in files:
                for symbol, raw in re.findall(r'(\w+)\s*=\s*`([^`]+)`', path.read_text()):
                    if symbol in readers:
                        add(name, str(path.relative_to(ROOT)) + "#" + symbol, json.loads(raw), "merge")
                        found.add(symbol)
            if not readers or readers != found:
                raise ValueError(f"unresolved served ABI constants for {name}: {readers - found}")
        else:
            origin = f"precompiles/{name}/abi.json"
            add(name, origin, json.loads((ROOT / origin).read_text()), "merge")
    for origin in sorted(set(historical)):
        add("version-switch predecessor", origin, json.loads((ROOT / origin).read_text()), "historical", origin.split("/")[1])
    snapshot = json.loads((HERE / "precompiles_historical.json").read_text())
    add("audit-22.30.135 snapshot", "precompiles_historical.json", snapshot, "historical")
    # The frozen snapshot concatenates four producer ABIs without address fields.
    # Require explicit provenance for any change to its partition.
    for name, start, end, first, last in [
        ("addr", 0, 12, "associate", "LayerXUnbound"),
        ("layerxexchange", 12, 29, "MarginDeposited", "withdrawMargin"),
        ("layerxBridge", 29, 38, "bridgeIn", "BridgeOut"),
        ("launchpad", 38, 163, "DEFAULT_ADMIN_ROLE", "TokenDeployed"),
    ]:
        if len(snapshot) != 163 or snapshot[start]["name"] != first or snapshot[end - 1]["name"] != last:
            raise ValueError("historical ABI snapshot changed; check producer boundaries")
        register(name, snapshot[start:end], "historical")
    for contract in contracts.values():
        contract["historical"] = [entry for entry in contract["historical"] if entry not in contract["current"]]

    # Keep distinct indexed layouts and overloads; canonical JSON only deduplicates
    # identical ABI records, never signatures with different input types.
    unique = {json.dumps(item, sort_keys=True, separators=(",", ":")): item for item in entries}
    abi = [unique[key] for key in sorted(unique)]
    return abi, inventory, contracts


def render_contracts(contracts):
    # Keep one entry per line so an ABI edit produces a local diff.
    rows = []
    for address, contract in sorted(contracts.items()):
        fields = ['    "name": ' + json.dumps(contract["name"])]
        for version in ("current", "historical"):
            items = [json.dumps(item, sort_keys=True) for item in contract[version]]
            body = "\n      " + ",\n      ".join(items) + "\n    " if items else ""
            fields.append(f'    "{version}": [{body}]')
        rows.append(f'  "{address}": {{\n' + ",\n".join(fields) + "\n  }")
    return "{\n" + ",\n".join(rows) + "\n}\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stdout", action="store_true")
    mode.add_argument("--check", action="store_true")
    args = parser.parse_args()
    abi, inventory, contracts = generate()
    rendered = json.dumps({"inventory": inventory, "abi": abi}, indent=2) + "\n"
    if args.stdout:
        sys.stdout.write(rendered)
        return
    outputs = {HERE / "precompiles.json": rendered, BACKEND: render_contracts(contracts)}
    for path, content in outputs.items():
        if args.check:
            if not path.exists() or path.read_text() != content:
                sys.exit(f"stale ABI table: {path}")
        else:
            path.write_text(content)


if __name__ == "__main__":
    main()
