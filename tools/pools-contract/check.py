#!/usr/bin/env python3
"""Check the network-owned declarations against the frozen pools contract."""

import argparse
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
# P5 references a Solidity seam which is not included in the network pack.
# These field types follow the Price and AggregateExt network declarations.
ROUND_FIELDS = (
    ("uint256", "indexPrice"), ("uint256", "markPrice"),
    ("uint64", "timestampMs"), ("uint64", "newestSourceMs"),
    ("int64", "height"), ("uint32", "sources"),
    ("uint32", "reportingPowerBps"), ("uint32", "dispersionBps"),
    ("uint64", "roundSeq"), ("bool", "fresh"),
)
EVENT_FIELDS = (
    ("uint256", "indexed", "marketId"), ("uint256", "indexPrice"),
    ("uint256", "markPrice"), ("uint64", "timestampMs"),
    ("uint32", "sources"), ("uint32", "dispersionBps"),
    ("uint64", "roundSeq"),
)


class ContractError(ValueError):
    pass


def clean(source):
    return re.sub(r"//[^\n]*|/\*.*?\*/", "", source, flags=re.S)


def tokens(source):
    return re.findall(r"[A-Za-z_][A-Za-z_0-9]*|\[|\]", source)


def declarations(source):
    source = clean(source)
    structs = {}
    for name, body in re.findall(r"\bstruct\s+(\w+)\s*\{([^}]*)\}", source):
        if name in structs:
            raise ContractError("duplicate struct declaration")
        structs[name] = [tuple(tokens(field)) for field in body.split(";") if field.strip()]
    functions = {}
    for name, args, tail in re.findall(r"\bfunction\s+(\w+)\s*\(([^)]*)\)([^;{]*);", source):
        if name not in ("getRound", "getRounds"):
            continue
        if name in functions:
            raise ContractError("duplicate v2 function declaration")
        result = re.fullmatch(r"\s*external\s+view\s+returns\s*\(([^)]*)\)\s*", tail)
        if not result:
            raise ContractError("v2 views must be external view functions")
        functions[name] = (tokens(args), tokens(result[1]))
    events = re.findall(r"\bevent\s+PriceAggregated\s*\(([^)]*)\)\s*;", source)
    if len(events) != len(re.findall(r"\bevent\s+PriceAggregated\b", source)):
        raise ContractError("malformed PriceAggregated declaration")
    if len(events) > 1:
        raise ContractError("duplicate PriceAggregated declaration")
    return structs, functions, [tuple(tokens(p)) for p in events[0].split(",")] if events else None


def check(root, member):
    document = member.read_text()
    match = re.search(r"^# EvoSwap pools interface contract (\d+\.\d+\.\d+)\s*$", document, re.M)
    if not match:
        raise ContractError("contract member has no version heading")
    version = match[1]
    if f"This member is version {version}." not in document:
        raise ContractError("contract heading and P12 version disagree")
    notices = []
    version_file = root / "precompiles/pmmmath/version.go"
    if version_file.exists():
        versions = re.findall(r'\bContractVersion\s*(?:string\s*)?=\s*"([^"\n]+)"', clean(version_file.read_text()))
        if versions != [version]:
            raise ContractError("pmmmath ContractVersion differs from the contract member")
        notices.append("pmmmath: version matches " + version)
    else:
        notices.append("pmmmath: absent (not checked)")
    feed = root / "precompiles/pricefeed/PriceFeed.sol"
    if not feed.exists():
        return notices + ["PriceFeed: absent (not checked)"]
    source = clean(feed.read_text())
    address = re.findall(r"\bPRICEFEED_PRECOMPILE_ADDRESS\s*=\s*(0x[0-9a-fA-F]+)\s*;", source)
    if len(address) != 1 or int(address[0], 16) != 0x1020:
        raise ContractError("PriceFeed address must be 0x1020")
    structs, functions, event = declarations(source)
    if not re.search(r"\b(getRounds?|Round|PriceAggregated)\b", source):
        return notices + ["PriceFeed: v1 only (v2 not checked)"]
    expected_fields = list(ROUND_FIELDS)
    expected_event = list(EVENT_FIELDS)
    seam = member.parent.parent / "seams/pools/src/interfaces/IPriceFeedV2.sol"
    if seam.exists():
        seam_structs, seam_functions, seam_event = declarations(seam.read_text())
        if "Round" not in seam_structs or set(seam_functions) != {"getRound", "getRounds"}:
            raise ContractError("v2 seam is incomplete")
        expected_fields = seam_structs["Round"]
        if seam_event is not None:
            expected_event = seam_event
    else:
        notices.append("PriceFeed: using P5/network field assumptions; v2 Solidity seam absent")
    if structs.get("Round") != expected_fields:
        raise ContractError("PriceFeed Round fields differ from the v2 contract")
    for name, array in (("getRound", False), ("getRounds", True)):
        if name not in functions:
            raise ContractError("PriceFeed is missing " + name)
        args, result = functions[name]
        prefix = ["uint256"] + (["[", "]", "calldata"] if array else [])
        returned = ["Round"] + (["[", "]"] if array else []) + ["memory"]
        if args[:len(prefix)] != prefix or len(args) not in (len(prefix), len(prefix) + 1):
            raise ContractError(name + " input differs from the v2 contract")
        if result[:len(returned)] != returned or len(result) not in (len(returned), len(returned) + 1):
            raise ContractError(name + " return differs from the v2 contract")
    # P5's synthetic receipt emits this log independently of the read interface.
    if event is None:
        notices.append("PriceFeed: PriceAggregated declaration absent (synthetic receipt not checked)")
    elif event != expected_event:
        raise ContractError("PriceAggregated fields differ from the v2 contract")
    return notices + ["PriceFeed: v2 declarations match"]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--member", required=True, type=Path)
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)
    try:
        for notice in check(args.root.resolve(), args.member.resolve()):
            print(notice)
    except (OSError, ValueError) as error:
        print("pools-contract: " + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
