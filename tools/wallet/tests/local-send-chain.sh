#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $# == 1 && -n "$1" ]] || { echo 'usage: local-send-chain.sh RECORD' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
record=$(realpath -m "$1")
[[ -d "$(dirname "$record")" && ! -d "$record" ]] || { echo 'record parent must exist' >&2; exit 2; }
run=$(mktemp -d "${TMPDIR:-/tmp}/local-send-chain.XXXXXXXX")
export LOCAL_SEND_RUN="$run" LOCAL_SEND_RECORD="$record" LOCAL_SEND_ROOT="$root"
(
  cd "$root/apps/wallet"
  pnpm exec node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Wallet } from 'ethers';

const sender = Wallet.createRandom();
const recipient = Wallet.createRandom();
const device = (wallet) => ({ address: wallet.address, entropy: wallet.mnemonic.entropy });
writeFileSync(join(process.env.LOCAL_SEND_RUN, 'accounts.json'), JSON.stringify({
  sender: device(sender), recipient: device(recipient), fundingKey: sender.privateKey,
}), { mode: 0o600, flag: 'wx' });
JS
)
python3 - <<'PY'
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(os.environ['LOCAL_SEND_ROOT'])
run = Path(os.environ['LOCAL_SEND_RUN'])
sys.path.insert(0, str(root / 'tools/qualification/paxeer-x/fixtures'))
from merged_runtime_fixture import RuntimeFixture, prepare_launch_runtime, reserve_ports

fixture = None
try:
    binary = shutil.which('paxd')
    if binary is None:
        gopath = subprocess.check_output(['go', 'env', 'GOPATH'], text=True).strip().split(os.pathsep)[0]
        binary = str(Path(gopath) / 'bin/paxd')
    binary = Path(binary).resolve(strict=True)
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise RuntimeError('the installed node executable is required')
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    accounts = json.loads((run / 'accounts.json').read_text())
    fixture = prepare_launch_runtime(run / 'leader', binary, revision,
                                     [accounts['sender']['address']],
                                     int(accounts['fundingKey'], 16), accounts['recipient']['address'])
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
    os.environ['LOCAL_SEND_RPC'] = fixture.rpc_url
    command = ['pnpm', 'exec', 'vitest', 'run', '--config', 'vitest.proof.config.ts',
               '--reporter=default', '--reporter=json', '--outputFile=' + str(run / 'report.json')]
    with (run / 'proof.log').open('wb') as output:
        result = subprocess.run(command, cwd=root / 'apps/wallet', env=os.environ,
                                stdout=output, stderr=subprocess.STDOUT, timeout=240)
    report = json.loads((run / 'report.json').read_text())
    output = (run / 'proof.log').read_text() + (run / 'report.json').read_text()
    secrets = [accounts['fundingKey'][2:], accounts['sender']['entropy'][2:],
               accounts['recipient']['entropy'][2:]]
    if any(secret.lower() in output.lower() for secret in secrets):
        raise RuntimeError('proof output must not contain signing material')
    print((run / 'proof.log').read_text(), end='')
    if result.returncode != 0 or report.get('success') is not True:
        raise RuntimeError('local send proof must pass')
    cases = [case for suite in report['testResults'] for case in suite['assertionResults']]
    expected = 'local_native_and_token_send_execute_on_the_test_chain'
    if len(cases) != 1 or cases[0]['title'] != expected or cases[0]['status'] != 'passed':
        raise RuntimeError('the local native and token send case must execute and pass')
    if report['numTotalTests'] != 1 or report['numPassedTests'] != 1:
        raise RuntimeError('the local send proof must count one passing case')
    if report['numPendingTests'] != 0 or report['numTodoTests'] != 0:
        raise RuntimeError('local send cases must not be todo or skipped')
    record = expected + ' = true\ncases_todo_or_skipped = 0\nsequencer_enabled = true\n'
    Path(os.environ['LOCAL_SEND_RECORD']).write_text(record)
    public = root / 'spec/layerx-merge/programme/records/apps/wallet/22.44.294.kvx'
    public.write_text(record)
finally:
    if fixture is not None:
        fixture.cleanup()
    print('Private chain evidence: ' + str(run), flush=True)
PY
