from functools import cache
from pathlib import Path

from programme.decisions import load_index, render_record, strip_review_marks
from programme.kvx import KvxValue, load

ROOT = Path(__file__).resolve().parents[4]
SPEC_PATH = ROOT / "spec/layerx-merge/spec.kvx"


@cache
def _spec() -> dict[str, dict[str, KvxValue]]:
    return load(SPEC_PATH)


def test_records_1_to_11_match_index() -> None:
    index = load_index()
    spec = _spec()
    for identifier in range(1, 12):
        entry = index[identifier]
        name = f"decision.{identifier}"
        decision = spec[name]
        assert entry["record"] == f"spec/layerx-merge/docs/decisions/D{identifier}.md"
        assert entry["carry"] == decision["carry"]
        assert entry["binds"]
        assert len(entry["binds"]) == len(set(entry["binds"]))
        resolutions = [
            section
            for section_name, section in spec.items()
            if section_name.startswith("resolution.")
            and name in section.get("applies_to", [])
        ]
        assert resolutions, name
        bound_tasks = {
            target.removeprefix("task.")
            for section in resolutions
            for target in section["applies_to"]
            if target.startswith("task.")
        }
        assert set(entry["binds"]) == bound_tasks
        assert all(f"task.{task}" in spec for task in entry["binds"])
        record = (ROOT / entry["record"]).read_bytes()
        assert strip_review_marks(record.decode("utf-8"), entry["record"], ROOT) == strip_review_marks(render_record(entry, spec), entry["record"], ROOT), entry["record"]
        text = record.decode("utf-8")
        normalized = strip_review_marks(text, entry["record"], ROOT)
        assert strip_review_marks(f"Carry status: `{entry['carry']}`.", entry["record"], ROOT) in normalized
        assert strip_review_marks(f"## Value\n\n{decision['value']}\n\n", entry["record"], ROOT) in normalized
        expected_basis = (
            f"## Code basis\n\nBasis revision: `{entry['basis_revision']}`.\n\n"
            f"{entry['basis']}\n\n"
        )
        assert strip_review_marks(expected_basis, entry["record"], ROOT) in normalized
        assert strip_review_marks(f"Basis revision: `{entry['basis_revision']}`.", entry["record"], ROOT) in normalized
        assert all(strip_review_marks(f"- `task.{task}`\n", entry["record"], ROOT) in normalized for task in entry["binds"])
