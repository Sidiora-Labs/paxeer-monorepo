from __future__ import annotations

import re
import shlex
import subprocess
from collections.abc import Mapping, Sequence
from os import PathLike
from pathlib import Path
from typing import NotRequired, TypedDict

from . import evidence
from .kvx import KvxValue, load

PLAN_PATH = Path(__file__).resolve().parent / "data/activation-plan.kvx"
GOLDEN_PATH = PLAN_PATH.parent / "goldens/merge-bringup.kvx"
RUNBOOK_PATH = PLAN_PATH.parents[2] / "docs/activation-runbook.md"
ANCHOR_STORE_DELETE = "v7.0-anchor-store-delete"
STAGE_2 = "v7.3.0"
KNOWN_UPGRADE_PLANS = (
    "v6.9",
    "v6.10",
    "v6.12.0",
    "v7.0",
    ANCHOR_STORE_DELETE,
    STAGE_2,
)
# Registered plans that knownUpgradePlans leaves out: name, handler, effect.
SCHEDULED_ONLY_PLANS = (
    ("v7.1.0", "inline", "records the height; stores and module versions stay"),
    ("v7.2.0", "inline", "records the height; stores and module versions stay"),
    ("v7.2.1", "runPerpsV2Upgrade", "migrates the perps module from version 1; adds no store"),
)
MERGE_STORE_KEYS = {
    "sequencer": "SequencerStoreKey",
    "layerxledger": "LayerXLedgerStoreKey",
    "layerxauth": "LayerXAuthStoreKey",
    "layerxpay": "LayerXPayStoreKey",
    "layerxchains": "LayerXChainsStoreKey",
    "layerxprograms": "LayerXProgramsStoreKey",
    "layerxagent": "LayerXAgentStoreKey",
    "lxphost": "LayerXHostStoreKey",
}
PRECOMPILE_GATES = {
    "v6.9": "activationPrecompileGate",
    "v7.0": "mergePrecompileGate",
    STAGE_2: "goal2PrecompileGate",
}
_GO_TOKEN = re.compile(
    r'//[^\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|`[^`]*`|'
    r"'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z_0-9]*|\n|[^\S\n]+|.",
)


class PlanError(ValueError):
    pass


class Plan(TypedDict):
    name: str
    handler: str
    store_added: list[str]
    store_deleted: list[str]
    precompile_gate: NotRequired[str]


def constant_sites(root: str | PathLike[str]) -> list[str]:
    root = Path(root)
    sites: list[str] = []
    for path in sorted(root.rglob("*.go")):
        source = path.read_text(encoding="utf-8")
        if '"v7.0"' not in source and "`v7.0`" not in source:
            continue
        tokens: list[str] = []
        for match in _GO_TOKEN.finditer(source):
            token = match.group()
            if token.startswith(("//", "/*")):
                if "\n" in token:
                    tokens.append("\n")
            elif token == "\n" or not token.isspace():
                tokens.append(token)
        in_const = False
        grouped = False
        depth = 0
        previous = ""
        for token in tokens:
            if token == "const":
                in_const = True
                grouped = False
            elif in_const:
                if token in ('"v7.0"', "`v7.0`"):
                    sites.append(path.relative_to(root).as_posix())
                    break
                if token == "(":
                    if previous == "const":
                        grouped = True
                    depth += 1
                elif token == ")":
                    depth -= 1
                    if grouped and depth == 0:
                        in_const = False
                elif depth == 0 and (
                    token == ";"
                    or (
                        token == "\n"
                        and previous
                        and (previous[-1].isalnum() or previous[-1] in "_\"`')]}")
                        and previous != "const"
                    )
                ):
                    in_const = False
            if token != "\n":
                previous = token
    return sites


def _store_names(name: str, key: str, value: KvxValue | None) -> list[str]:
    if not isinstance(value, list) or not all(
        isinstance(store, str) and store.strip() for store in value
    ):
        raise ValueError(f"plan {name}: {key} must be a list of store names")
    return value


def validate(plans: Sequence[Plan]) -> None:
    seen: set[str] = set()
    for plan in plans:
        name = plan.get("name")
        if ANCHOR_STORE_DELETE in seen and name != STAGE_2:
            raise ValueError(f"plan {name} follows {ANCHOR_STORE_DELETE}")
        if not isinstance(name, str) or not name.strip():
            raise ValueError("plan is missing a name")
        if name in seen:
            raise ValueError(f"repeated plan name: {name}")
        handler = plan.get("handler")
        if not isinstance(handler, str) or not handler.strip():
            raise ValueError(f"plan {name} is missing a handler")
        seen.add(name)


def check_gates(plans: Sequence[Plan]) -> None:
    validate(plans)
    for plan in plans:
        name = plan["name"]
        expected = PRECOMPILE_GATES.get(name)
        if expected is not None:
            if plan.get("precompile_gate") != expected:
                raise PlanError(f"plan {name}: precompile_gate must name {expected}")
        elif "precompile_gate" in plan:
            raise PlanError(f"plan {name}: no precompile_gate is declared in node")


def pending_rule(plans: Sequence[Plan]) -> dict[str, str]:
    rules: dict[str, str] = {}
    for plan in plans:
        name = plan["name"]
        if name not in KNOWN_UPGRADE_PLANS:
            rules[name] = "never applied"
        elif name == "v6.9":
            rules[name] = "done_height == 0 and not activation_modules_present"
        else:
            rules[name] = "done_height == 0"
    return rules


def load_plans(path: str | PathLike[str] = PLAN_PATH) -> list[Plan]:
    plans: list[Plan] = []
    for section, fields in load(path).items():
        if section == "meta":
            if (
                type(fields.get("format_version")) is not int
                or fields["format_version"] != 1
            ):
                raise ValueError("activation plan format_version must be integer 1")
            continue
        if not section.startswith("plan."):
            raise ValueError(f"unexpected activation plan section: {section}")
        name = section.removeprefix("plan.")
        handler = fields.get("handler")
        if not isinstance(handler, str) or not handler.strip():
            raise ValueError(f"plan {name} is missing a handler")
        added = _store_names(name, "store_added", fields.get("store_added"))
        deleted = _store_names(name, "store_deleted", fields.get("store_deleted"))
        plan = Plan(name=name, handler=handler, store_added=added, store_deleted=deleted)
        if "precompile_gate" in fields:
            gate = fields["precompile_gate"]
            if not isinstance(gate, str) or not gate.strip():
                raise PlanError(f"plan {name}: precompile_gate must name a gate function")
            plan["precompile_gate"] = gate
        plans.append(plan)
    validate(plans)
    return plans


def run_goldens(
    goldens: Mapping[str, Mapping[str, KvxValue]],
    root: str | PathLike[str],
    log_dir: str | PathLike[str],
) -> dict[str, bool]:
    if not goldens:
        raise ValueError("bring-up goldens must contain at least one case")
    commands: dict[str, list[str]] = {}
    for section, fields in goldens.items():
        if not re.fullmatch(r"golden\.[A-Za-z0-9_-]+", section):
            raise ValueError(f"unexpected bring-up golden section: {section}")
        command = fields.get("command")
        if not isinstance(command, str) or not command.strip():
            raise ValueError(f"{section}: command must be a nonempty string")
        arguments = shlex.split(command)
        if not arguments:
            raise ValueError(f"{section}: command must contain an executable")
        if type(fields.get("expect_exit")) is not int:
            raise TypeError(f"{section}: expect_exit must be an integer")
        commands[section] = arguments
    root = Path(root).resolve()
    directory = (root / log_dir).resolve()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    revision = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=root,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    results: dict[str, bool] = {}
    for section, arguments in commands.items():
        fields = goldens[section]
        log_path = directory / f"{section}.log"
        exit_code = evidence.run(
            [
                "bash",
                "-c",
                'cd -- "$1" && shift && exec "$@"',
                "bring-up-golden",
                str(root),
                *arguments,
            ],
            log_path,
        )
        line = evidence.evidence_line(revision, fields["command"], exit_code, log_path)
        with (directory / "evidence.log").open("a", encoding="utf-8") as ledger:
            ledger.write(line + "\n")
        print(line, flush=True)
        results[section] = exit_code == fields["expect_exit"]
    return results


def _runbook_value(value: KvxValue) -> str:
    text = ", ".join(value) if isinstance(value, list) else str(value)
    return text.replace("|", "\\|").replace("\n", "<br>")


def render_runbook(
    plans: Sequence[Plan], goldens: Mapping[str, Mapping[str, KvxValue]]
) -> str:
    """Render the activation inventory and bring-up expectations as Markdown."""
    check_gates(plans)
    rules = pending_rule(plans)
    lines = [
        "# Activation runbook",
        "",
        "Generated from `programme/data/activation-plan.kvx` and",
        "`programme/data/goldens/merge-bringup.kvx`. Do not edit this file by hand.",
        "From the repository root, regenerate it with:",
        "",
        "```sh",
        "PYTHONPATH=spec/layerx-merge python3 -m programme.activation",
        "```",
        "",
        "## Plans",
        "",
        "`node/upgrades.go:knownUpgradePlans` names the six explicit plans below. Apply",
        "them in this order, each one only when it is pending for the starting chain",
        "state and has an assigned height. Do not replay",
        "plans already applied. Historical tag-based handlers remain registered separately.",
        "The upgrade info file names the plan and its activation height; the store loader",
        "and handler must use that same plan.",
        "The file height must equal the last committed height plus one at startup.",
        "`v7.3.0` is unreleased and has no height: do not write an upgrade info file for it.",
        "",
        "| Plan | Handler | Stores added | Stores deleted | Precompile gate | Pending rule |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    deferred: list[Plan] = []
    for plan in plans:
        if plan["name"] not in KNOWN_UPGRADE_PLANS:
            deferred.append(plan)
            continue
        cells = [
            plan["name"],
            plan["handler"],
            ", ".join(plan["store_added"]) or "none",
            ", ".join(plan["store_deleted"]) or "none",
            plan.get("precompile_gate", "none"),
            rules[plan["name"]],
        ]
        lines.append("| " + " | ".join(_runbook_value(cell) for cell in cells) + " |")
    if deferred:
        lines.extend(["", "Additional plan data outside `knownUpgradePlans`:", ""])
        for plan in deferred:
            lines.append(
                f"- `{plan['name']}`: handler `{plan['handler']}`; "
                f"stores added: {_runbook_value(plan['store_added']) or 'none'}; "
                f"stores deleted: {_runbook_value(plan['store_deleted']) or 'none'}; "
                f"pending rule: {rules[plan['name']]}."
            )
    lines.extend(
        [
            "",
            "## Plans applied by the chain's schedule only",
            "",
            "`node/upgrades.go` registers these plans too, but `knownUpgradePlans` leaves them",
            "out: they apply only at the height of a plan scheduled on the chain, never from",
            "an upgrade info file. `v7.2.1` is unreleased and has no height. An `inline`",
            "handler is a function inside `RegisterUpgradeHandlers`.",
            "",
            "| Plan | Handler | Effect |",
            "| --- | --- | --- |",
        ]
    )
    for row in SCHEDULED_ONLY_PLANS:
        lines.append("| " + " | ".join(row) + " |")
    lines.extend(
        [
            "",
            "## Merge stores",
            "",
            "The merge adds these stores without deleting or renaming any store:",
            "",
            "| Store-key constant | On-disk store |",
            "| --- | --- |",
        ]
    )
    for plan in plans:
        if plan["name"] == "v7.0":
            for store in plan["store_added"]:
                lines.append(f"| `storekeys.{MERGE_STORE_KEYS[store]}` | `{store}` |")
    lines.extend(
        [
            "",
            "At `v7.0`, `mergeUpgradePlan` retires anchor writes, returns guarantor bonds",
            "and releases retired custody balances. Historical anchor reads remain served.",
            "Only the later `v7.0-anchor-store-delete` store loader deletes `layerxanchor`;",
            "its registered `runAnchorStoreDeleteUpgrade` handler requires `v7.0` to have",
            "completed at a positive height below the deletion height before running module",
            "migrations. Schedule that plan after merge acceptance with a separate height,",
            "backup and evidence record. The anchor address stays registered and all its",
            "methods then refuse.",
        ]
    )
    lines.extend(
        [
            "",
            "## Bring-up checks",
            "",
            "These are golden test expectations, not evidence of a live activation.",
            "Run each command from the repository root and check its expected exit.",
            "For refusal cases, the Go test checks the handler error and exits zero",
            "when its assertions pass. The error need not appear in the test output.",
        ]
    )
    for section, fields in goldens.items():
        if not section.startswith("golden."):
            raise ValueError(f"unexpected bring-up golden section: {section}")
        case = section.removeprefix("golden.")
        lines.extend(
            [
                "",
                f"### {case}",
                "",
                f"Test: `{fields['test']}`. Expected test exit: `{fields['expect_exit']}`.",
                "",
                "```sh",
                str(fields["command"]),
                "```",
                "",
            ]
        )
        if "expect_text" in fields:
            lines.append(f"Expected handler error contains: `{fields['expect_text']}`.")
        elif case == "custody-release":
            lines.append("The authority receives every retired custody balance.")
        elif case == "anchor-retired":
            lines.append("After anchor store deletion, every anchor selector reverts.")
        elif case == "accepted":
            lines.append("Expected outcome: the merge plan is accepted.")
        inputs = {
            key: value
            for key, value in fields.items()
            if key not in {"test", "command", "expect_exit", "expect_text"}
        }
        if inputs:
            lines.extend(["", "| Golden input | Value |", "| --- | --- |"])
            for key, value in inputs.items():
                lines.append(f"| `{key}` | `{_runbook_value(value)}` |")
    lines.extend(
        [
            "",
            "## Refusals",
            "",
            "The merge handler rejects a plan at the wrong block height or a replay of",
            "a completed upgrade. If a plan is scheduled, its name, height and info",
            "must match the executing plan.",
            "",
            "Sequencer genesis must be valid, with a nonempty leader list and zero",
            "`lastSeq`. A receipt key must cover the first sequenced height (the plan",
            "height plus one), even when genesis sets an explicit activation height.",
            "",
            "If anchor retirement, custody release, launchpad role installation or",
            "Programs schedule installation fails, the handler discards the cached changes.",
            "A refusal stops the block that would apply the plan.",
            "",
            "Each refusal case below lists the expected fragment of the handler error.",
            "",
            "| Case | Handler error contains |",
            "| --- | --- |",
        ]
    )
    for section, fields in goldens.items():
        if "expect_text" in fields:
            lines.append(
                f"| {section.removeprefix('golden.')} | "
                f"`{_runbook_value(fields['expect_text'])}` |"
            )
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    RUNBOOK_PATH.write_bytes(
        render_runbook(load_plans(), load(GOLDEN_PATH)).encode("utf-8")
    )
