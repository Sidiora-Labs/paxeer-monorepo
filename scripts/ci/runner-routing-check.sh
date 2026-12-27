#!/bin/sh
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"

container_runtime_use() {
    exec python3 - "$@" <<'PY'
import glob
import os
import re
import sys

import yaml

# Jobs that keep their runs-on line byte for byte: workflow file, job, reason class, original runs-on.
EXCLUDED = """
ci.yml                          c17                              sanitizer         ubuntu-24.04
codeql.yml                      analyze                          codeql            ubuntu-24.04
docs-site.yml                   deploy                           publishing-credential ubuntu-24.04
scorecard.yml                   analysis                         scorecard         ubuntu-24.04
explorer-build.yml              explorer-backend                 container         ubuntu-24.04
explorer-build.yml              explorer-lint-backend            docker-command    ubuntu-24.04
explorer-images.yml             publish                          docker-action     ubuntu-24.04
mirror-live.yml                 publish-retrieve                 layerx-testnet    [self-hosted, layerx-testnet]
mirror-verification-live.yml    mirror-only                      layerx-testnet    [self-hosted, layerx-testnet]
paxeer-cross-arch-build.yml     macos-arm64                      macos             macos-15
paxeer-db-tests.yml             test                             docker-action     ubuntu-24.04
paxeer-db-tests.yml             coverage                         docker-action     ubuntu-24.04
paxeer-docker-build.yml         pax-images                       docker-action     ubuntu-24.04
paxeer-docker-publish.yml       pax-images                       docker-action     ubuntu-24.04
paxeer-ecr.yml                  publisher                        ecr               ubuntu-24.04
paxeer-go-test.yml              test                             docker-action     ubuntu-24.04
paxeer-go-test.yml              coverage                         docker-action     ubuntu-24.04
paxeer-go-test.yml              autobahn-integration             docker-command    ubuntu-24.04
paxeer-hpx-registry.yml         release                          macos             macos-15
paxeer-integration-test.yml     prepare-cluster                  docker-action     ubuntu-24.04
paxeer-integration-test.yml     integration-tests                docker-action     ubuntu-24.04
paxeer-libwasmvm.yml            build                            docker-command    ubuntu-24.04
paxeer-nightly-ecr.yml          publish                          ecr               ubuntu-24.04
paxeer-ghcr-integration-test-cleanup.yml cleanup                   publishing-credential ubuntu-24.04
paxeer-proto-registry.yml       push                             publishing-credential ubuntu-24.04
paxeer-release-publish.yml      releaser                         publishing-credential ubuntu-24.04
perps-data-test.yml             database-tests                   services          ubuntu-24.04
platform.yml                    ios-application-artifact         macos             macos-15
platform.yml                    real-ios-journey                 macos             macos-15
platform.yml                    release-pipeline                 release-pipeline  ubuntu-24.04
platform.yml                    publish-crates-io                publish           ubuntu-24.04
platform.yml                    publish-npm                      publish           ubuntu-24.04
platform.yml                    publish-pypi                     publish           ubuntu-24.04
platform.yml                    publish-go-modules               publish           ubuntu-24.04
platform.yml                    publish-maven-central            publish           ubuntu-24.04
platform.yml                    publish-swiftpm                  publish           ubuntu-24.04
platform.yml                    publish-nuget                    publish           ubuntu-24.04
programs-conformance.yml        deterministic-execution          matrix-runner     ${{ matrix.os }}
publish-images.yml              plan                             publish           ubuntu-24.04
publish-images.yml              images                           publish           ubuntu-24.04
publish-images.yml              images-dependent                 publish           ubuntu-24.04
publish-images.yml              gate                             publish           ubuntu-24.04
publish-images.yml              publish                          docker-command    ubuntu-24.04
publish-images.yml              attest                           docker-command    ubuntu-24.04
publish-images.yml              promote                          docker-command    ubuntu-24.04
"""

# Jobs that must be routed whatever else changes.
REQUIRED_ROUTED = """
runner-canary.yml               canary
"""

REASONS = {
    "codeql", "scorecard", "container", "services", "docker-action", "docker-command",
    "ecr", "ko", "cosign", "provenance", "macos", "windows", "matrix-runner",
    "layerx-testnet", "publish", "release-pipeline", "publishing-credential", "sanitizer",
}

# Commands that need a container runtime.
CONTAINER_RUNTIME = re.compile(
    r"(?:^|[;&|(`])\s*(?:sudo\s+)?(?:docker|podman)\s"
    r"|scripts/explorer/lint-backend\.sh"
    r"|services/explorer/deploy/tools/mix-in-builder\.sh"
    r"|(?:^|[;&|(`])\s*(?:sudo\s+)?make[ \t]+"
    r"(?:[^\n;&|]*[ \t]+)?autobahn-integration-test(?=\s|$)",
    re.MULTILINE,
)
MATRIX_REFERENCE = re.compile(r"\$\{\{\s*matrix\.([A-Za-z0-9_-]+)\s*\}\}")
# A routed job may provision its runtime explicitly before its first use.
# Match the whole setup, including its runtime check and final version read.
CONTAINER_SETUP = """if ! docker version >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install --yes docker.io acl
  sudo systemctl start docker
  if [ ! -r /var/run/docker.sock ] || [ ! -w /var/run/docker.sock ]; then
    sudo setfacl -m "u:$(id -u):rw" /var/run/docker.sock
  fi
fi
docker version --format '{{.Server.Version}}'"""
CONTAINER_SETUP_RETRY = CONTAINER_SETUP.replace(
    "sudo apt-get update\n  sudo apt-get install --yes docker.io acl",
    'bash "$GITHUB_WORKSPACE/scripts/ci/install-system-packages.sh" --yes docker.io acl',
)
SHELL_REFERENCE = re.compile(r"\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))")

ROUTED = re.compile(
    r"^\$\{\{ \(github\.event_name == 'pull_request' && "
    r"github\.event\.pull_request\.head\.repo\.full_name != github\.repository\) && "
    r"'(ubuntu-24\.04|ubuntu-latest)' \|\| vars\.CI_LINUX_RUNNER \|\| "
    r"'(ubuntu-24\.04|ubuntu-latest)' \}\}$"
)

failures = []


def matrix_combinations(body):
    matrix = (body.get("strategy") or {}).get("matrix")
    if not isinstance(matrix, dict):
        return [{}]
    combinations = [{}]
    for key, values in matrix.items():
        if key in ("include", "exclude") or not isinstance(values, list):
            continue
        combinations = [dict(combination, **{key: str(value)}) for combination in combinations for value in values]
    for extra in matrix.get("include") or []:
        if isinstance(extra, dict):
            combinations.append({key: str(value) for key, value in extra.items()})
    return combinations


def render_matrix(text, combination):
    return MATRIX_REFERENCE.sub(lambda match: combination.get(match.group(1), match.group(0)), str(text))


def container_runtime_use(body):
    job_env = body.get("env") if isinstance(body.get("env"), dict) else {}
    for combination in matrix_combinations(body):
        runtime_ready = False
        checkout_ready = False
        for step in body.get("steps") or []:
            if not isinstance(step, dict):
                continue
            if (str(step.get("uses", "")).startswith("actions/checkout@")
                    and "if" not in step and not step.get("continue-on-error")
                    and not (step.get("with") or {}).get("path")):
                checkout_ready = True
            if "run" not in step:
                continue
            step_env = step.get("env") if isinstance(step.get("env"), dict) else {}
            env = {key: render_matrix(value, combination) for key, value in {**job_env, **step_env}.items()}
            command = SHELL_REFERENCE.sub(
                lambda match: env.get(match.group(1) or match.group(2), match.group(0)),
                render_matrix(step["run"], combination),
            )
            setup = command.strip() == CONTAINER_SETUP or (
                checkout_ready and command.strip() == CONTAINER_SETUP_RETRY
            )
            if (setup and "if" not in step
                    and not step.get("continue-on-error") and "if" not in body
                    and not body.get("continue-on-error")):
                runtime_ready = True
                continue
            if CONTAINER_RUNTIME.search(command) and not runtime_ready:
                return combination, step.get("name", command.strip())
    return None


def fail(path, job, message):
    failures.append(f"{path}: job {job}: {message}")


excluded = {}
for line in EXCLUDED.strip().splitlines():
    name, job, reason, original = line.split(None, 3)
    if reason not in REASONS:
        fail(".github/workflows/" + name, job, f"unknown exclusion reason class {reason}")
    excluded[(name, job)] = (reason, original.strip())

required_routed = set()
for line in REQUIRED_ROUTED.strip().splitlines():
    name, job = line.split()
    required_routed.add((name, job))


def raw_runs_on(path):
    jobs = {}
    in_jobs = False
    job = None
    with open(path, encoding="utf-8") as handle:
        for text in handle:
            text = text.rstrip("\n")
            if re.match(r"^\S", text):
                in_jobs = text.rstrip() == "jobs:"
                job = None
                continue
            if not in_jobs:
                continue
            match = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", text)
            if match:
                job = match.group(1)
                continue
            match = re.match(r"^    runs-on:\s*(.*?)\s*$", text)
            if match and job is not None:
                jobs[job] = match.group(1)
    return jobs


seen = set()
for path in sorted(glob.glob(".github/workflows/*.yml") + glob.glob(".github/workflows/*.yaml")):
    name = os.path.basename(path)
    with open(path, encoding="utf-8") as handle:
        document = yaml.safe_load(handle)
    parsed_jobs = (document or {}).get("jobs") or {}
    raw = raw_runs_on(path)
    for job, body in parsed_jobs.items():
        seen.add((name, job))
        body = body or {}
        if "runs-on" not in body:
            if (name, job) in excluded or (name, job) in required_routed:
                fail(path, job, "listed job has no runs-on")
            continue
        value = raw.get(job)
        if value is None:
            fail(path, job, "runs-on is not written on the job's own line")
            continue
        if (name, job) in excluded:
            reason, original = excluded[(name, job)]
            if value != original:
                fail(path, job, f"excluded ({reason}) runs-on changed from {original!r} to {value!r}")
            continue
        match = ROUTED.match(value)
        if match:
            if match.group(1) != match.group(2):
                fail(path, job, "routing expression fallbacks differ")
            use = container_runtime_use(body)
            if use is not None:
                combination, step = use
                fail(
                    path,
                    job,
                    f"routed job needs a container runtime the routed runner image lacks (step {step!r}, matrix {combination}); "
                    "keep it on a hosted runner and list it as docker-command",
                )
            continue
        if "CI_LINUX_RUNNER" in value:
            fail(path, job, f"routing expression differs from the required form: {value}")
        else:
            fail(path, job, f"routed job has a fixed runner: {value}")

for name, job in sorted(excluded):
    if (name, job) not in seen:
        fail(".github/workflows/" + name, job, "excluded job does not exist")
for name, job in sorted(required_routed):
    if (name, job) not in seen:
        fail(".github/workflows/" + name, job, "required routed job does not exist")

if failures:
    for failure in failures:
        print(failure, file=sys.stderr)
    sys.exit(1)
PY
}

container_runtime_use "$@"
