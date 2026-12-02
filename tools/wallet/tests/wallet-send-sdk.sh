#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo 'usage: wallet-send-sdk.sh RECORD' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
record=$(realpath -m "$1")
[[ -d "$(dirname "$record")" && ! -d "$record" ]] || { echo 'record parent must exist' >&2; exit 2; }
run=$(mktemp -d "${TMPDIR:-/tmp}/wallet-send-sdk.XXXXXXXX")
chmod 711 "$run"
trap 'echo "Private wallet send evidence: $run" >&2' EXIT
export WALLET_SEND_SDK_RUN="$run" WALLET_SEND_SDK_RECORD="$record" WALLET_SEND_SDK_ROOT="$root"
if [[ -z ${PG_BIN_DIR:-} ]]; then
  PG_BIN_DIR=$(pg_config --bindir)
  export PG_BIN_DIR
fi
[[ -x "$PG_BIN_DIR/initdb" && -x "$PG_BIN_DIR/pg_ctl" ]] || { echo 'PostgreSQL server binaries are required' >&2; exit 1; }
npm --prefix "$run/contracts" install --ignore-scripts --no-audit --no-fund solc@0.8.30 @openzeppelin/contracts@5.4.0 > "$run/contracts-install.log" 2>&1
cargo build --locked --manifest-path "$root/services/interop/Cargo.toml" -p layerx-gas-station --bin paxeer-gas-station --target-dir "$run/station-target" > "$run/station-build.log" 2>&1
(
  cd "$root/services/wallet/gateway"
  pnpm exec tsx test/e2e/wallet-send-sdk.assets.ts "$run"
)
python3 - <<'PY'
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(os.environ['WALLET_SEND_SDK_ROOT'])
run = Path(os.environ['WALLET_SEND_SDK_RUN'])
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
                                     [account['address'] for account in accounts],
                                     int(accounts[0]['privateKey'], 16), accounts[2]['address'])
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
    genesis_path = Path(fixture.config['bootstrap']['native_inputs']) / 'genesis.json'
    genesis = json.loads(genesis_path.read_text())
    evm = json.loads((run / 'evm-genesis.json').read_text())
    for field in ('codes', 'states'):
        genesis['app_state']['evm'][field] = [*(genesis['app_state']['evm'].get(field) or []), *evm[field]]
    genesis_path.write_text(json.dumps(genesis, separators=(',', ':')) + '\n')
    fixture.generate()
    fixture.start(sequencer=False)
    fixture.committed_readiness()
    fixture.cleanup()
    fixture.start(sequencer=True)
    fixture.readiness()
    os.environ['WALLET_SEND_SDK_RPC'] = fixture.rpc_url
    command = ['pnpm', 'exec', 'vitest', 'run', '--config', 'test/e2e/wallet-send-sdk.config.ts',
               '--reporter=default', '--reporter=json', '--outputFile=' + str(run / 'report.json')]
    with (run / 'proof.log').open('wb') as output:
        result = subprocess.run(command, cwd=root / 'services/wallet/gateway', env=os.environ,
                                stdout=output, stderr=subprocess.STDOUT)
    if not (run / 'report.json').is_file():
        print((run / 'proof.log').read_text(), end='')
        raise RuntimeError('wallet SDK proof report is required')
    report = json.loads((run / 'report.json').read_text())
    cases = [case for suite in report['testResults'] for case in suite['assertionResults']]
    expected = [
        'sdk_embedded_native_send_executes_on_the_test_chain',
        'sdk_embedded_token_send_executes_on_the_test_chain',
        'provision_without_station_is_a_typed_connect_error',
        'embedded_account_without_a_station_connects_and_pays_its_own_fee',
    ]
    secrets = [account['privateKey'][2:] for account in accounts]
    if (run / 'retained-secrets.json').is_file():
        secrets.extend(json.loads((run / 'retained-secrets.json').read_text()))
    output = (run / 'proof.log').read_text() + (run / 'report.json').read_text()
    if any(secret.lower() in output.lower() for secret in secrets):
        raise RuntimeError('proof output must not contain signing material')
    print((run / 'proof.log').read_text(), end='')
    if result.returncode != 0 or report.get('success') is not True:
        raise RuntimeError('wallet SDK send cases must all pass')
    if len(cases) != len(expected) or {case['title'] for case in cases} != set(expected):
        raise RuntimeError('all four wallet SDK send cases must execute')
    if any(case['status'] != 'passed' for case in cases) or report['numPendingTests'] or report['numTodoTests']:
        raise RuntimeError('wallet SDK send cases must not be todo or skipped')
    record = ''.join(name + ' = true\n' for name in expected)
    record += 'cases_todo_or_skipped = 0\nsequencer_enabled = true\n'
    Path(os.environ['WALLET_SEND_SDK_RECORD']).write_text(record)
    public = root / 'spec/layerx-merge/programme/records/services/wallet/gateway/22.44.335.kvx'
    public.write_text(record)
finally:
    if fixture is not None:
        fixture.cleanup()
    print('Private chain evidence: ' + str(run), flush=True)
PY
