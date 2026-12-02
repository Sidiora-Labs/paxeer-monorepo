#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo 'usage: send-idempotency.sh RECORD' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
record=$(realpath -m "$1")
[[ -d "$(dirname "$record")" && ! -d "$record" ]] || { echo 'record parent must exist' >&2; exit 2; }
run=$(mktemp -d "${TMPDIR:-/tmp}/send-idempotency.XXXXXXXX")
chmod 711 "$run"
export SEND_IDEMPOTENCY_RUN="$run" SEND_IDEMPOTENCY_RECORD="$record" SEND_IDEMPOTENCY_ROOT="$root"
if [[ -z ${PG_BIN_DIR:-} ]]; then
  PG_BIN_DIR=$(pg_config --bindir)
  export PG_BIN_DIR
fi
[[ -x "$PG_BIN_DIR/initdb" && -x "$PG_BIN_DIR/pg_ctl" ]] || { echo 'PostgreSQL server binaries are required' >&2; exit 1; }
(
  cd "$root/services/wallet/gateway"
  pnpm exec tsx test/e2e/sequencer-nonce-gap.accounts.ts "$run/accounts.json"
)
python3 - <<'PY'
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(os.environ['SEND_IDEMPOTENCY_ROOT'])
run = Path(os.environ['SEND_IDEMPOTENCY_RUN'])
sys.path.insert(0, str(root / 'tools/qualification/paxeer-x/fixtures'))
from merged_runtime_fixture import RuntimeFixture, prepare_launch_runtime, reserve_ports

binary = shutil.which('paxd')
if binary is None:
    gopath = subprocess.check_output(['go', 'env', 'GOPATH'], text=True).strip().split(os.pathsep)[0]
    binary = str(Path(gopath) / 'bin/paxd')
binary = Path(binary).resolve(strict=True)
if not binary.is_file() or not os.access(binary, os.X_OK):
    raise SystemExit('the installed node executable is required')
revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
accounts = json.loads((run / 'accounts.json').read_text())
fixture = None
try:
    fixture = prepare_launch_runtime(run / 'leader', binary, revision,
                                     [account['address'] for account in accounts[:9]],
                                     int(accounts[0]['privateKey'], 16), accounts[8]['address'])
    assert isinstance(fixture, RuntimeFixture)
    ports = reserve_ports(1)
    p2p = ports[0].getsockname()[1]
    ports[0].close()
    config = Path(fixture.config['bootstrap']['native_inputs']) / 'config.toml'
    section = ''
    lines = config.read_text().splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.startswith('['):
            section = line.strip()
        if section == '[p2p]' and line.startswith('laddr = '):
            lines[index] = f'laddr = "tcp://127.0.0.1:{p2p}"\n'
    config.write_text(''.join(lines))
    fixture.generate()
    fixture.start(sequencer=False)
    fixture.committed_readiness()
    fixture.cleanup()
    fixture.start(sequencer=True)
    fixture.readiness()
    os.environ['SEND_IDEMPOTENCY_RPC'] = fixture.rpc_url
    command = ['pnpm', 'exec', 'vitest', 'run', '--config', 'test/e2e/send-idempotency.config.ts',
               '--reporter=default', '--reporter=json', '--outputFile=' + str(run / 'report.json')]
    with (run / 'proof.log').open('wb') as output:
        result = subprocess.run(command, cwd=root / 'services/wallet/gateway', env=os.environ,
                                stdout=output, stderr=subprocess.STDOUT)
    report = json.loads((run / 'report.json').read_text())
    cases = [case for suite in report['testResults'] for case in suite['assertionResults']]
    expected = [
        'identical_payment_twice_executes_twice',
        'retry_with_the_same_key_returns_the_first_hash',
        'refused_send_releases_its_reservation',
        'identical_repeat_answers_with_the_earlier_outcome_and_never_with_a_500',
    ]
    secrets = [account['privateKey'][2:] for account in accounts]
    secrets.extend(json.loads((run / 'retained-secrets.json').read_text()))
    output = (run / 'proof.log').read_text() + (run / 'report.json').read_text()
    if any(secret.lower() in output.lower() for secret in secrets):
        raise RuntimeError('proof output must not contain signing material')
    print((run / 'proof.log').read_text(), end='')
    if result.returncode != 0 or report.get('success') is not True:
        raise RuntimeError('send idempotency cases must all pass')
    if len(cases) != len(expected) or {case['title'] for case in cases} != set(expected):
        raise RuntimeError('all four send idempotency cases must execute')
    if any(case['status'] != 'passed' for case in cases) or report['numPendingTests'] or report['numTodoTests']:
        raise RuntimeError('send idempotency cases must not be todo or skipped')
    record = ''.join(name + ' = true\n' for name in expected)
    record += 'cases_todo_or_skipped = 0\nsequencer_enabled = true\n'
    Path(os.environ['SEND_IDEMPOTENCY_RECORD']).write_text(record)
    public = root / 'spec/layerx-merge/programme/records/services/wallet/gateway/22.44.293.kvx'
    public.write_text(record)
finally:
    if fixture is not None:
        fixture.cleanup()
    print('Private chain evidence: ' + str(run), flush=True)
PY
