"""Exercise the case check through its command-line interface."""

import ast
import json
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "tools/ci/case_run_check.py"
ALLOW_LIST = ROOT / "tools/ci/case_run_allow.json"
PROJECT = "apps/wallet"
CASE_FILE = "apps/wallet/src/session.test.ts"
FULL_NAME = "session restores the account"


def run_check(directory, *arguments):
    return subprocess.run(
        [sys.executable, "-B", str(SCRIPT), *map(str, arguments)],
        cwd=directory,
        capture_output=True,
        text=True,
        timeout=30,
    )


def write_report(directory, statuses, filename="report.json", file=CASE_FILE):
    # Vitest 4.1.12: JsonReporter.onTestRunEnd and JsonAssertionResult.
    assertions = [
        {
            "ancestorTitles": name.split(" ")[:1],
            "fullName": name,
            "status": status,
            "title": name.split(" ", 1)[-1],
            "duration": 1 if status in {"passed", "failed"} else 0,
            "failureMessages": ["AssertionError: account differs"] if status == "failed" else [],
            "meta": {},
            "tags": [],
        }
        for name, status in statuses
    ]
    failed = any(status == "failed" for _, status in statuses)
    report = {
        "numTotalTestSuites": 1,
        "numPassedTestSuites": int(not failed),
        "numFailedTestSuites": int(failed),
        "numPendingTestSuites": 0,
        "numTotalTests": len(assertions),
        "numPassedTests": sum(status == "passed" for _, status in statuses),
        "numFailedTests": sum(status == "failed" for _, status in statuses),
        "numPendingTests": sum(status in {"skipped", "pending"} for _, status in statuses),
        "numTodoTests": sum(status == "todo" for _, status in statuses),
        "startTime": 1000,
        "success": not failed,
        "snapshot": {
            "added": 0, "didUpdate": False, "failure": False,
            "filesAdded": 0, "filesRemoved": 0, "filesRemovedList": [],
            "filesUnmatched": 0, "filesUpdated": 0, "matched": 0,
            "total": 0, "unchecked": 0, "uncheckedKeysByFile": [],
            "unmatched": 0, "updated": 0,
        },
        "testResults": [{
            "name": f"/checkout/monorepo/{file}",
            "status": "failed" if failed else "passed",
            "message": "",
            "startTime": 1000,
            "endTime": 1001,
            "assertionResults": assertions,
        }],
    }
    path = directory / filename
    path.write_text(json.dumps(report), encoding="utf-8")
    return path


def allow_entry(name=FULL_NAME, file=CASE_FILE):
    return {
        "file": file,
        "case": name,
        "cause": "The case awaits its scheduled implementation.",
        "ending_task": "22.44.236",
    }


def write_allow_list(directory, entries):
    projects = {"apps/wallet": entries, "sdk/wallet": [], "services/wallet": []}
    path = directory / "allow.json"
    path.write_text(json.dumps(projects), encoding="utf-8")
    return path


def assert_refused_case(result, name, status, file=CASE_FILE):
    assert result.returncode == 1, result.stdout + result.stderr
    assert result.stdout.splitlines() == [f"{PROJECT}\t{file}\t{name}\t{status}"]
    assert result.stderr == ""


def test_report_with_a_todo_case_is_refused(tmp_path):
    report = write_report(tmp_path, [("session opens", "passed"), (FULL_NAME, "todo")])
    assert_refused_case(run_check(tmp_path, "report", PROJECT, report), FULL_NAME, "todo")


def test_report_with_a_skipped_case_is_refused(tmp_path):
    for status in ("skipped", "pending", "disabled"):
        report = write_report(tmp_path, [("session opens", "passed"), (FULL_NAME, status)])
        assert_refused_case(run_check(tmp_path, "report", PROJECT, report), FULL_NAME, status)


def test_report_with_a_failed_case_is_refused_also_where_an_entry_names_it(tmp_path):
    report = write_report(tmp_path, [("session opens", "passed"), (FULL_NAME, "failed")])
    assert_refused_case(run_check(tmp_path, "report", PROJECT, report), FULL_NAME, "failed")
    allow = write_allow_list(tmp_path, [allow_entry()])
    result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
    assert_refused_case(result, FULL_NAME, "failed")


def test_named_allow_entry_lets_exactly_that_case_pass(tmp_path):
    other = "session restores another account"
    report = write_report(tmp_path, [(FULL_NAME, "todo"), (other, "todo")])
    allow = write_allow_list(tmp_path, [allow_entry()])
    result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
    assert_refused_case(result, other, "todo")
    allow = write_allow_list(tmp_path, [allow_entry(), allow_entry(other)])
    result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout == f"{PROJECT}: cases=2 passed=0 allowed=2\n"
    assert result.stderr == ""

    for status in ("todo", "skipped", "pending"):
        report = write_report(tmp_path, [(FULL_NAME, status), ("session opens", "passed")])
        result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stdout == f"{PROJECT}: cases=2 passed=1 allowed=1\n"

    for file, name in (
        (CASE_FILE, FULL_NAME + " again"),
        ("apps/wallet/src/other.test.ts", FULL_NAME),
        ("apps/wallet/src/prefixsession.test.ts", FULL_NAME),
        ("sdk/wallet/test/session.test.ts", FULL_NAME),
    ):
        report = write_report(tmp_path, [(name, "todo")], file=file)
        result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
        assert_refused_case(result, name, "todo", file)
    report = write_report(tmp_path, [(FULL_NAME, "todo")], file="sdk/wallet/test/session.test.ts")
    result = run_check(tmp_path, "report", "sdk/wallet", report, "--allow-list", allow)
    assert result.returncode == 1
    assert result.stdout == f"sdk/wallet\tsdk/wallet/test/session.test.ts\t{FULL_NAME}\ttodo\n"


def test_allow_list_of_the_wallet_projects_starts_empty(tmp_path):
    expected = {"apps/wallet": [], "sdk/wallet": [], "services/wallet": []}
    assert json.loads(ALLOW_LIST.read_text(encoding="utf-8")) == expected
    report = write_report(tmp_path, [(FULL_NAME, "passed")])
    entry = allow_entry()
    invalid_entries = [
        [dict((key, value) for key, value in entry.items() if key != field)]
        for field in entry
    ]
    invalid_entries += [[{**entry, field: ""}] for field in entry]
    invalid_entries += [[{**entry, field: None}] for field in entry]
    invalid_entries += [
        [{**entry, "extra": "value"}], [entry, entry],
        [entry, {**entry, "cause": "A separate sentence describes the same case."}],
        ["case"], {}, None,
        [{**entry, "file": "/" + CASE_FILE}],
        [{**entry, "file": "../" + CASE_FILE}],
    ]
    allow = tmp_path / "allow.json"
    invalid_lists = [[], None, {}, {**expected, "other/project": []}]
    invalid_lists += [{**expected, PROJECT: entries} for entries in invalid_entries]
    for value in invalid_lists:
        allow.write_text(json.dumps(value), encoding="utf-8")
        result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
        assert result.returncode == 2, result.stdout + result.stderr
        assert result.stdout == ""
        assert len(result.stderr.splitlines()) == 1
    allow.write_text('{"apps/wallet": [], "apps/wallet": [], "sdk/wallet": [], "services/wallet": []}')
    result = run_check(tmp_path, "report", PROJECT, report, "--allow-list", allow)
    assert result.returncode == 2
    assert "duplicate JSON member" in result.stderr


def test_registration_with_the_function_alone_is_refused_by_the_source_scan(tmp_path):
    for suffix in ("ts", "tsx", "mts", "js", "jsx", "mjs"):
        case = tmp_path / f"registration.test.{suffix}"
        case.write_text("function opens() {}\ntest(opens);\nit(opens)\n", encoding="utf-8")
        result = run_check(tmp_path, "scan", case)
        assert result.returncode == 1, result.stdout + result.stderr
        assert result.stdout.splitlines() == [f"{case}:2: test(opens)", f"{case}:3: it(opens)"]
        assert result.stderr == ""
    nested = tmp_path / "nested"
    nested.mkdir()
    case = nested / "multiline.test.ts"
    case.write_text("test(\n  /* account case */ opens\n);\n", encoding="utf-8")
    result = run_check(tmp_path, "scan", tmp_path, case)
    assert result.returncode == 1
    assert len(result.stdout.splitlines()) == 13
    assert result.stdout.splitlines().count(f"{case}:1: test(opens)") == 1


def test_registration_with_name_and_function_passes_the_source_scan(tmp_path):
    case = tmp_path / "named.test.ts"
    case.write_text(
        "function opens() {}\n"
        "test(opens.name, opens);\nit('opens', opens);\ntest('named todo');\n"
        "test.each([1])('number', opens);\nit.each([1])('number', opens);\n"
        "// test(opens);\n// it(opens)\n"
        "/* test(opens);\nit(opens); */\n"
        "const text = 'test(opens)';\nconst template = `it(opens)`;\n"
        "expression.test(value);\nexpression?.test(value);\n"
        "function test(value) {}\nconst object = { it(value) {} };\n",
        encoding="utf-8",
    )
    (tmp_path / "helper.ts").write_text("test(opens);\n", encoding="utf-8")
    result = run_check(tmp_path, "scan", case, tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout == result.stderr == ""


def test_report_without_a_case_is_refused(tmp_path):
    report = write_report(tmp_path, [])
    passed = write_report(tmp_path, [(FULL_NAME, "passed")], filename="passed.json")
    for reports in ((report,), (report, passed)):
        result = run_check(tmp_path, "report", PROJECT, *reports)
        assert result.returncode == 1, result.stdout + result.stderr
        assert result.stdout == f"{PROJECT}\t{report}\tno cases\n"
        assert result.stderr == ""
    report.write_text('{"testResults": []}', encoding="utf-8")
    assert run_check(tmp_path, "report", PROJECT, report).returncode == 1
    result = run_check(tmp_path, "report", PROJECT, passed, passed)
    assert result.returncode == 0
    assert result.stdout == f"{PROJECT}: cases=2 passed=2 allowed=0\n"


def test_unreadable_report_ends_with_a_usage_error(tmp_path):
    report = tmp_path / "report.json"
    invalid_reports = [
        "not JSON", "[]", "null", "{}", '{"testResults": null}',
        '{"testResults": [{}]}',
        '{"testResults": [{"name": "apps/wallet/a.test.ts"}]}',
        '{"testResults": [{"name": "apps/wallet/a.test.ts", "assertionResults": null}]}',
    ]
    for value in invalid_reports:
        report.write_text(value, encoding="utf-8")
        result = run_check(tmp_path, "report", PROJECT, report)
        assert result.returncode == 2, result.stdout + result.stderr
        assert result.stdout == ""
        assert len(result.stderr.splitlines()) == 1
        assert str(report) in result.stderr
    for field in ("fullName", "status"):
        report = write_report(tmp_path, [(FULL_NAME, "passed")])
        value = json.loads(report.read_text())
        del value["testResults"][0]["assertionResults"][0][field]
        report.write_text(json.dumps(value))
        result = run_check(tmp_path, "report", PROJECT, report)
        assert result.returncode == 2
        assert field in result.stderr
    report = write_report(tmp_path, [(FULL_NAME, "passed")])
    for arguments, message in (
        (("report", "other/project", report), "unknown project"),
        (("report", PROJECT, tmp_path / "missing.json"), "cannot read JSON"),
        (("scan", tmp_path / "missing"), "path does not exist"),
        (("unknown",), "invalid choice"),
        (("scan",), "required"),
        (("report", PROJECT, report, "--allow-list", tmp_path / "missing.json"), "cannot read JSON"),
    ):
        result = run_check(tmp_path, *arguments)
        assert result.returncode == 2, result.stdout + result.stderr
        assert result.stdout == ""
        assert len(result.stderr.splitlines()) == 1
        assert message in result.stderr


def file_snapshot(directory):
    return {
        path.relative_to(directory).as_posix(): (
            path.stat().st_size, path.stat().st_mtime_ns, path.stat().st_ctime_ns
        )
        for path in directory.rglob("*") if path.is_file()
    }


def test_check_writes_nothing_and_starts_no_process(tmp_path):
    source = SCRIPT.read_text(encoding="utf-8")
    imports = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            imports.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imports.add(node.module)
    assert imports <= {"argparse", "json", "pathlib", "re", "sys"}
    report = write_report(tmp_path, [(FULL_NAME, "passed")])
    allow = write_allow_list(tmp_path, [])
    case = tmp_path / "named.test.ts"
    case.write_text("test('opens', opens);\n", encoding="utf-8")
    before = file_snapshot(tmp_path)
    audit_runner = """
import os
import runpy
import sys

def audit(event, args):
    if event == 'open':
        mode, flags = args[1:3]
        assert not mode or not any(flag in mode for flag in 'wax+'), args
        assert not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND), args
    assert not event.startswith(('subprocess.', 'socket.')), event
    assert event not in {
        'os.system', 'os.exec', 'os.posix_spawn', 'os.fork', 'os.forkpty',
        'os.remove', 'os.rename', 'os.mkdir', 'os.rmdir', 'os.truncate',
        'os.chmod', 'os.chown', 'os.utime', 'os.link', 'os.symlink',
    }, event

sys.argv = sys.argv[1:]
sys.addaudithook(audit)
runpy.run_path(sys.argv[0], run_name='__main__')
"""
    for arguments in (
        ("report", PROJECT, str(report), "--allow-list", str(allow)),
        ("scan", str(tmp_path)),
    ):
        result = subprocess.run(
            [sys.executable, "-B", "-c", audit_runner, str(SCRIPT), *arguments],
            cwd=tmp_path,
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stderr == ""
        assert file_snapshot(tmp_path) == before
