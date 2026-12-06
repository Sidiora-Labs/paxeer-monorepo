#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MIX_ENV=test
export CHAIN_TYPE=paxeer_x
export ERL_FLAGS="+S 4:4"

# The web test helper starts Wallaby even for controller-only suites.
if [ "${1:-}" = mix ] && [ "${2:-}" = test ]; then
  browser_version=144.0.7559.133
  browser_cache="$PWD/.cache/test-browser/$browser_version"
  python3 - "$browser_cache" "$browser_version" <<'PY'
import fcntl
import hashlib
import os
from pathlib import Path
import platform
import shutil
import sys
import tempfile
import urllib.request
import zipfile

cache = Path(sys.argv[1])
version = sys.argv[2]
if platform.system() != "Linux" or platform.machine() != "x86_64":
    raise SystemExit("The test browser packages require Linux x86_64.")

archives = {
    "chrome": "5c954856e798132fb6dec4971049fda0cd042f89a9dff3ee460f75f52a48208a",
    "chromedriver": "4b27e92604394d5f716cca15dac40f587e6b63cf9233f4e01e80507af3f0936a",
}
cache.parent.mkdir(parents=True, exist_ok=True)
with (cache.parent / ".lock").open("a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    executables = [cache / "bin" / name for name in ("google-chrome", "chromedriver")]
    if (cache / ".complete").is_file() and all(os.access(path, os.X_OK) for path in executables):
        sys.exit(0)

    print("Preparing Chrome test dependencies (144.0.7559.133).", flush=True)
    with tempfile.TemporaryDirectory(prefix=".install-", dir=cache.parent) as temporary:
        staging = Path(temporary) / "browser"
        staging.mkdir()
        for name, expected in archives.items():
            filename = f"{name}-linux64.zip"
            url = f"https://storage.googleapis.com/chrome-for-testing-public/{version}/linux64/{filename}"
            archive = Path(temporary) / filename
            digest = hashlib.sha256()
            with urllib.request.urlopen(url, timeout=60) as response, archive.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
            if digest.hexdigest() != expected:
                raise SystemExit(f"Checksum mismatch for {filename}.")
            with zipfile.ZipFile(archive) as package:
                package.extractall(staging)
                for member in package.infolist():
                    permissions = (member.external_attr >> 16) & 0o777
                    if permissions:
                        (staging / member.filename).chmod(permissions)

        (staging / "bin").mkdir()
        (staging / "bin" / "google-chrome").symlink_to("../chrome-linux64/chrome")
        (staging / "bin" / "chromedriver").symlink_to("../chromedriver-linux64/chromedriver")
        (staging / ".complete").touch()
        if cache.exists():
            shutil.rmtree(cache)
        staging.rename(cache)
PY
  export PATH="$browser_cache/bin:$PATH"
fi

pg_bin="$(pg_config --bindir)"
if [ -x /usr/lib/postgresql/16/bin/initdb ]; then pg_bin=/usr/lib/postgresql/16/bin; fi
cluster="$(mktemp -d "$PWD/.test-postgres.XXXXXX")"
pg_run=()
if [ "$(id -u)" = 0 ]; then
  chown postgres:postgres "$cluster"
  pg_run=(runuser -u postgres --)
fi
cleanup() {
  "${pg_run[@]}" "$pg_bin/pg_ctl" -D "$cluster/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf -- "$cluster"
}
trap cleanup EXIT
"${pg_run[@]}" "$pg_bin/initdb" -D "$cluster/data" -A trust -U postgres >/dev/null
port="$(python3 - <<'PY'
import socket
with socket.socket() as s:
    s.bind(('127.0.0.1', 0))
    print(s.getsockname()[1])
PY
)"
"${pg_run[@]}" "$pg_bin/pg_ctl" -D "$cluster/data" -l "$cluster/postgres.log" -o "-h 127.0.0.1 -p $port -k $cluster" -w start >/dev/null
export TEST_DATABASE_URL="postgresql://postgres:@127.0.0.1:$port/explorer_test"
export TEST_DATABASE_READ_ONLY_API_URL="$TEST_DATABASE_URL"

# Each umbrella test helper owns its application and database sandbox lifecycle.
python3 - "$@" <<'PY'
import re
import subprocess
import sys

command = sys.argv[1:]
selectors = command[2:]
matches = [re.fullmatch(r"apps/([a-z_]+)/test/.+\.exs(?::[0-9:]+)?", path) for path in selectors]
if command[:2] == ["mix", "test"] and selectors and all(matches):
    suites = {}
    for path, match in zip(selectors, matches):
        suites.setdefault(match.group(1), []).append(path)
    status = 0
    for application, paths in suites.items():
        print(f"Running {application} tests in a separate process.", flush=True)
        result = subprocess.run(["mix", "test", *paths])
        if result.returncode:
            status = status or (result.returncode if result.returncode > 0 else 1)
    sys.exit(status)

sys.exit(subprocess.run(command).returncode)
PY
