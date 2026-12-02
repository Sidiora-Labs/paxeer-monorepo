#!/usr/bin/env python3
"""Read Vitest JSON reports or scan case files for unnamed registrations."""

import argparse
import json
from pathlib import Path, PurePosixPath
import re
import sys


ROOT = Path(__file__).resolve().parents[2]
ALLOW_LIST = Path(__file__).with_name("case_run_allow.json")
PROJECTS = {"apps/wallet", "sdk/wallet", "services/wallet"}
CASE_SUFFIXES = (
    ".test.ts", ".test.tsx", ".test.mts", ".test.js", ".test.jsx", ".test.mjs"
)
ALLOW_FIELDS = {"file", "case", "cause", "ending_task"}
ALLOW_STATUSES = {"todo", "skipped", "pending"}
TOKENS = re.compile(
    r"(?P<space>\s+)"
    r"|(?P<comment>//[^\r\n]*|/\*[\s\S]*?\*/)"
    r"|(?P<literal>'(?:\\[\s\S]|[^'\\])*'"
    r'|"(?:\\[\s\S]|[^"\\])*"'
    r"|`(?:\\[\s\S]|[^`\\])*`)"
    r"|(?P<identifier>[$\w]+)"
    r"|(?P<punctuation>\?\.|[^\s])"
)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON member: {key}")
        result[key] = value
    return result


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object)
    except (OSError, UnicodeError, ValueError) as error:
        raise ValueError(f"{path}: cannot read JSON: {error}") from error


def nonempty_string(value):
    return isinstance(value, str) and bool(value.strip())


def read_allow_list(path):
    projects = read_json(path)
    if not isinstance(projects, dict) or set(projects) != PROJECTS:
        raise ValueError(f"{path}: expected an object naming the three wallet projects")
    for project, entries in projects.items():
        if not isinstance(entries, list):
            raise ValueError(f"{path}: {project}: expected a list of named cases")
        seen = set()
        for entry in entries:
            if not isinstance(entry, dict) or set(entry) != ALLOW_FIELDS:
                raise ValueError(f"{path}: {project}: expected file, case, cause and ending_task")
            if not all(nonempty_string(value) for value in entry.values()):
                raise ValueError(f"{path}: {project}: entry fields must be nonempty strings")
            file = PurePosixPath(entry["file"])
            if (
                file.is_absolute()
                or ".." in file.parts
                or file.as_posix() != entry["file"]
                or "\\" in entry["file"]
                or not entry["file"].endswith(CASE_SUFFIXES)
            ):
                raise ValueError(f"{path}: {project}: file must be a repository-relative case path")
            key = (entry["file"], entry["case"])
            if key in seen:
                raise ValueError(f"{path}: {project}: duplicate named case: {key}")
            seen.add(key)
    return projects


def repository_file(name, project):
    path = PurePosixPath(name.replace("\\", "/"))
    if ".." in path.parts:
        raise ValueError(f"invalid case path: {name}")
    root = PurePosixPath(ROOT.as_posix())
    if path.is_relative_to(root):
        return path.relative_to(root).as_posix()
    for index in range(len(path.parts) - 2, -1, -1):
        if PurePosixPath(*path.parts[index:index + 2]).as_posix() in PROJECTS:
            return PurePosixPath(*path.parts[index:]).as_posix()
    if not path.is_absolute():
        return path.as_posix()
    raise ValueError(f"case path does not name a repository file in {project}: {name}")


def read_report(path, project):
    report = read_json(path)
    if not isinstance(report, dict) or not isinstance(report.get("testResults"), list):
        raise ValueError(f"{path}: expected a Vitest report with testResults")
    cases = []
    for result in report["testResults"]:
        if (
            not isinstance(result, dict)
            or not nonempty_string(result.get("name"))
            or not isinstance(result.get("assertionResults"), list)
        ):
            raise ValueError(f"{path}: each testResults entry needs name and assertionResults")
        file = repository_file(result["name"], project)
        for case in result["assertionResults"]:
            if (
                not isinstance(case, dict)
                or not nonempty_string(case.get("fullName"))
                or not nonempty_string(case.get("status"))
            ):
                raise ValueError(f"{path}: each assertionResults entry needs fullName and status")
            cases.append((file, case["fullName"], case["status"]))
    return cases


def line_text(value):
    return str(value).replace("\r", "\\r").replace("\n", "\\n").replace("\t", "\\t")


def check_reports(project, paths, allow_path):
    projects = read_allow_list(allow_path)
    if project not in projects:
        raise ValueError(f"unknown project: {project}")
    reports = [(path, read_report(path, project)) for path in paths]
    total = passed = allowed = refused = 0
    for path, cases in reports:
        if not cases:
            print(f"{project}\t{line_text(path)}\tno cases")
            refused += 1
        for file, name, status in cases:
            total += 1
            if status == "passed":
                passed += 1
            elif status in ALLOW_STATUSES and any(
                (file == entry["file"] or file.endswith("/" + entry["file"]))
                and name == entry["case"]
                for entry in projects[project]
            ):
                allowed += 1
            else:
                print("\t".join(line_text(value) for value in (project, file, name, status)))
                refused += 1
    if refused:
        return 1
    print(f"{project}: cases={total} passed={passed} allowed={allowed}")
    return 0


def registrations(source):
    tokens = []
    line = 1
    for match in TOKENS.finditer(source):
        kind = match.lastgroup
        value = match.group()
        if kind not in {"space", "comment"}:
            tokens.append((kind, value, line))
        line += value.count("\n")
    for index in range(len(tokens) - 3):
        kind, value, line = tokens[index]
        argument = tokens[index + 2]
        if (
            kind == "identifier"
            and value in {"test", "it"}
            and tokens[index + 1][1] == "("
            and argument[0] == "identifier"
            and argument[1].replace("$", "_").isidentifier()
            and argument[1] not in {"true", "false", "null", "this", "super"}
            and tokens[index + 3][1] == ")"
            and (index == 0 or tokens[index - 1][1] not in {".", "?.", "function", "new"})
            and (index + 4 == len(tokens) or tokens[index + 4][1] != "{")
        ):
            yield line, value, argument[1]


def case_files(paths):
    pending = list(paths)
    directories = set()
    files = set()
    while pending:
        path = pending.pop()
        if not path.exists():
            raise ValueError(f"path does not exist: {path}")
        if path.is_dir():
            resolved = path.resolve()
            if resolved not in directories:
                directories.add(resolved)
                pending.extend(path.iterdir())
        elif path.name.endswith(CASE_SUFFIXES):
            files.add(path.resolve())
    return sorted(files)


def scan(paths):
    findings = []
    for path in case_files(paths):
        source = path.read_text(encoding="utf-8")
        file = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        for line, runner, name in registrations(source):
            findings.append(f"{line_text(file)}:{line}: {runner}({name})")
    for finding in findings:
        print(finding)
    return 1 if findings else 0


def main(argv=None):
    parser = Parser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    report_parser = modes.add_parser("report", help="check Vitest JSON reports")
    report_parser.add_argument("project")
    report_parser.add_argument("reports", nargs="+", type=Path)
    report_parser.add_argument("--allow-list", type=Path, default=ALLOW_LIST)
    scan_parser = modes.add_parser("scan", help="scan case file registrations")
    scan_parser.add_argument("paths", nargs="+", type=Path)
    try:
        args = parser.parse_args(argv)
        if args.mode == "report":
            return check_reports(args.project, args.reports, args.allow_list)
        return scan(args.paths)
    except (OSError, UnicodeError, ValueError) as error:
        print(f"case-run-check: {line_text(error)}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
