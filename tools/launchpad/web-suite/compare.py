"""Compare only observed outcomes, including failures before test collection."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SETUP = "[setup or collection]"


def compare(report):
    baseline = set()
    repaired = set()
    for filename in ("known-failures.json", "collection.json"):
        for row in json.loads((HERE / filename).read_text()):
            baseline.add((row["file"], row["test"]))
            if row.get("repaired"):
                repaired.add((row["file"], row["test"]))

    failed, passed = set(), set()
    count = 0
    for suite in report["testResults"]:
        file = suite["name"].split("/apps/launchpad/web/")[-1]
        cases = suite["assertionResults"]
        for case in cases:
            key = (file, case["fullName"].strip())
            if case["status"] == "failed":
                count += 1
                failed.add(key)
            elif case["status"] == "passed":
                passed.add(key)
        if suite["status"] == "failed" and not any(c["status"] == "failed" for c in cases):
            failed.add((file, SETUP))
        elif suite["status"] == "passed" and any(c["status"] == "passed" for c in cases):
            passed.add((file, SETUP))

    if count != report["numFailedTests"] or (not report["success"] and not failed):
        raise ValueError("Incomplete run or unreported Vitest error")
    new = failed - (baseline - repaired)
    for label, entries in (("Known failures", failed - new),
                           ("New failures", new),
                           ("Known failures now passing", (passed - failed) & baseline)):
        print(f"{label}: {len(entries)}")
        for file, test in sorted(entries):
            print(f"  {file}  {test}")
    return int(bool(new))


if __name__ == "__main__":
    try:
        sys.exit(compare(json.loads(Path(sys.argv[1]).read_text())))
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(f"Cannot compare Vitest report: {error}")
