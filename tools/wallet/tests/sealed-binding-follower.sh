#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $# == 1 && -n "$1" ]] || { echo 'usage: sealed-binding-follower.sh RECORD' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
record=$(realpath -m "$1")
[[ -d "$(dirname "$record")" && ! -d "$record" ]] || { echo 'record parent must exist' >&2; exit 2; }
run=$(mktemp -d "${TMPDIR:-/tmp}/sealed-binding-follower.XXXXXXXX")
# The database owner must be able to traverse the temporary parent.
chmod 711 "$run"
export TMPDIR="$run"
node_script="$root/tools/qualification/localnode/v6120-node.sh"
cleanup() {
  local status=$? home stop_status=0
  trap - EXIT INT TERM
  for home in "$run"/lx-localnode/node.*; do
    [[ -f "$home/.localnode" ]] || continue
    bash "$node_script" --stop "$home" >> "$run/run.log" 2>&1 || stop_status=$?
  done
  if [[ $stop_status == 0 ]]; then
    rm -rf -- "$run"
  else
    echo 'isolated node shutdown failed' >&2
    status=$stop_status
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export SEALED_BINDING_RECORD="$record"
export SEALED_BINDING_LOG="$run/run.log"
export SEALED_BINDING_SECRETS="$run/secrets.json"
if [[ -z ${PG_BIN_DIR:-} ]]; then
  PG_BIN_DIR=$(pg_config --bindir)
  export PG_BIN_DIR
fi
[[ -x "$PG_BIN_DIR/initdb" && -x "$PG_BIN_DIR/pg_ctl" ]] || { echo 'PostgreSQL server binaries are required' >&2; exit 1; }
started=$SECONDS
bash "$node_script" --sequencer --follower --env-out "$run/node.env" 2>&1 | tee "$run/run.log"
set -a
# This file is emitted by the local node command in the directory of this run.
. "$run/node.env"
set +a
python3 - "$run/node.env" <<'PY'
import ipaddress
import shlex
import sys
from urllib.parse import urlsplit

for line in open(sys.argv[1]):
    name, value = line.rstrip().split('=', 1)
    words = shlex.split(value)
    if len(words) != 1:
        raise SystemExit('invalid local node environment value')
    value = words[0]
    if '://' not in value:
        continue
    url = urlsplit(value)
    if url.scheme not in ('http', 'https') or url.username or url.password:
        raise SystemExit('invalid local node endpoint')
    if url.hostname != 'localhost' and not ipaddress.ip_address(url.hostname).is_loopback:
        raise SystemExit('local node endpoints must be loopback addresses')
PY
set +e
(
  cd "$root/services/wallet/gateway"
  pnpm exec vitest run --config vitest.proof.config.ts \
    --reporter=verbose --reporter=json --outputFile.json="$run/report.json"
) 2>&1 | tee -a "$run/run.log"
proof_status=${PIPESTATUS[0]}
set -e
python3 - "$run/report.json" "$record" "$run/run.log" "$run/secrets.json" "$proof_status" "$((SECONDS - started))" <<'PY'
import json
import pathlib
import re
import sys
from urllib.parse import urlsplit

report_path, record_path, log_path, secrets_path, status, elapsed = sys.argv[1:]
report = json.loads(pathlib.Path(report_path).read_text())
cases = [case for suite in report['testResults'] for case in suite['assertionResults']]
expected = {
    'sealed_wallet_first_binding_is_included_by_the_leader',
    'follower_applies_the_binding_and_reaches_the_same_state_root',
    'binding_reads_back_for_the_account_on_both_nodes',
    'second_binding_for_the_same_account_is_refused',
    'binding_below_the_threshold_of_the_set_is_refused',
    'binding_with_a_signature_that_the_identity_key_does_not_verify_is_refused',
    'record_holds_no_secret_of_the_run',
}
passed = sum(case['status'] == 'passed' for case in cases)
pending = sum(case['status'] in ('pending', 'todo', 'skipped', 'disabled') for case in cases)
record = pathlib.Path(record_path).read_text()
for key, value in [('cases', len(cases)), ('passed', passed), ('cases_todo_or_skipped', pending)]:
    record, count = re.subn(rf'^{key} = .*$', f'{key} = {value}', record, flags=re.M)
    if count != 1:
        raise SystemExit('record must contain each case count once')
record += f'duration_seconds = {elapsed}\n'
pathlib.Path(record_path).write_text(record)
if pathlib.Path(secrets_path).is_file():
    secrets = json.loads(pathlib.Path(secrets_path).read_text())
    text = record + pathlib.Path(log_path).read_text() + pathlib.Path(report_path).read_text()
    if any(secret in text for secret in secrets):
        raise SystemExit('run output contains secret material')
    for endpoint in re.findall(r'(?:https?|postgres)://[^\s\'"<>\\]+', text):
        if urlsplit(endpoint).hostname not in ('127.0.0.1', 'localhost', '::1'):
            raise SystemExit('run output contains a non-loopback endpoint')
else:
    raise SystemExit('run secret check did not finish')
if int(status) != 0 or report.get('success') is not True:
    raise SystemExit('proof cases did not all pass')
if {case['title'] for case in cases} != expected or len(cases) != 7 or passed != 7:
    raise SystemExit('all seven proof cases must execute and pass')
if pending != 0 or report['numPendingTests'] != 0 or report['numTodoTests'] != 0:
    raise SystemExit('proof cases must not be todo or skipped')
print(f'sealed binding follower: {passed} cases passed in {elapsed} seconds')
PY
