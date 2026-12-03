#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo 'usage: sequencer-nonce-gap.sh RECORD' >&2; exit 2; }
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
record=$(realpath -m "$1")
[[ -d "$(dirname "$record")" && ! -d "$record" ]] || { echo 'record parent must exist' >&2; exit 2; }
run=$(mktemp -d "${TMPDIR:-/tmp}/sequencer-nonce-gap.XXXXXXXX")
chmod 711 "$run"
export NONCE_GAP_RUN="$run" NONCE_GAP_RECORD="$record" NONCE_GAP_ROOT="$root"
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
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

root = Path(os.environ['NONCE_GAP_ROOT'])
run = Path(os.environ['NONCE_GAP_RUN'])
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
funded = [account['address'] for index, account in enumerate(accounts) if index != 9]
fixtures = []
try:
    leader = prepare_launch_runtime(run / 'leader', binary, revision, funded,
                                    int(accounts[0]['privateKey'], 16), accounts[9]['address'])
    member = prepare_launch_runtime(run / 'member', binary, revision, funded,
                                    int(accounts[0]['privateKey'], 16), accounts[9]['address'])
    assert isinstance(leader, RuntimeFixture) and isinstance(member, RuntimeFixture)
    # Both members use the same genesis authority and receipt signer.
    for name in ('genesis.json', 'priv_validator_key.json'):
        shutil.copyfile(run / 'leader/native-inputs' / name, run / 'member/native-inputs' / name)
    shutil.copyfile(run / 'leader/receipt.key', run / 'member/receipt.key')
    for fixture in (leader, member):
        fixtures.append(fixture)
        ports = reserve_ports(1)
        p2p = ports[0].getsockname()[1]
        ports[0].close()
        inputs = Path(fixture.config['bootstrap']['native_inputs'])
        config = inputs / 'config.toml'
        text = config.read_text()
        section = ''
        lines = text.splitlines(keepends=True)
        for index, line in enumerate(lines):
            if line.startswith('['):
                section = line.strip()
            if section == '[p2p]' and line.startswith('laddr = '):
                lines[index] = f'laddr = "tcp://127.0.0.1:{p2p}"\n'
        config.write_text(''.join(lines))
        app = inputs / 'app.toml'
        text = app.read_text()
        text, count = re.subn(r'(?m)^#? ?nonce-queue-lifetime = .*$',
                              'nonce-queue-lifetime = "5m"', text)
        if count != 1:
            raise RuntimeError('sequencer queue lifetime configuration is required')
        app.write_text(text)
        fixture.generate()
        fixture.start(sequencer=False)
        fixture.committed_readiness()
        fixture.cleanup()
    leader.start(sequencer=True)
    leader.readiness()
    member.start(sequencer=True)
    member.readiness()
    os.environ['NONCE_GAP_RPC'] = leader.rpc_url
    os.environ['NONCE_GAP_MEMBER_RPC'] = member.rpc_url
    command = ['pnpm', 'exec', 'vitest', 'run', '--config', 'test/e2e/sequencer-nonce-gap.config.ts',
               '--reporter=default', '--reporter=json', '--outputFile=' + str(run / 'report.json')]
    with (run / 'proof.log').open('wb') as output:
        result = subprocess.run(command, cwd=root / 'services/wallet/gateway', env=os.environ,
                                stdout=output, stderr=subprocess.STDOUT)
    report = json.loads((run / 'report.json').read_text())
    cases = [case for suite in report['testResults'] for case in suite['assertionResults']]
    expected = [
        'held_send_keeps_its_nonce_and_executes_after_the_gap_fills',
        'gateway_nonce_ahead_of_sequencer_reissues_the_missing_nonce',
        'member_known_unsequenced_nonce_is_released_after_grace',
        'supplied_nonce_above_the_lowest_free_nonce_is_refused_before_signing',
        'supplied_nonce_below_the_chain_count_is_refused_as_used',
        'held_send_is_an_outcome_and_its_repeat_answers_with_the_first_hash',
        'unknown_outcome_keeps_the_signed_bytes_and_ends_absent_with_the_nonce_free',
        'unknown_outcome_ends_replaced_when_another_hash_takes_the_nonce',
        'proof_relay_refuses_the_pending_tag_as_a_node_does',
        'two_hundred_supplied_sequential_nonces_are_accepted_and_mined',
        'next_nonce_after_a_success_answer_is_accepted_before_latest_shows_it',
        'two_sends_fifty_milliseconds_apart_are_both_accepted_and_mined',
        'held_send_whose_gap_never_fills_ends_absent_and_is_never_sent_again',
    ]
    secrets = [account['privateKey'][2:] for account in accounts]
    secrets.extend(json.loads((run / 'retained-secrets.json').read_text()))
    output = (run / 'proof.log').read_text() + (run / 'report.json').read_text()
    if any(secret.lower() in output.lower() for secret in secrets):
        raise RuntimeError('proof output must not contain signing material')
    print((run / 'proof.log').read_text(), end='')
    if result.returncode != 0 or report.get('success') is not True:
        raise RuntimeError('nonce gap cases must all pass')
    if len(cases) != len(expected) or {case['title'] for case in cases} != set(expected):
        raise RuntimeError('all thirteen nonce gap cases must execute')
    if any(case['status'] != 'passed' for case in cases) or report['numPendingTests'] or report['numTodoTests']:
        raise RuntimeError('nonce gap cases must not be todo or skipped')
    record = ''.join(name + ' = true\n' for name in expected)
    record += 'cases_todo_or_skipped = 0\nsequencer_enabled = true\n'
    record += 'run_note_setting_SEND_RESEND_WINDOW_SECONDS = 120\n'
    record += 'run_note_setting_SEND_RECONCILE_MAX_ROWS = 200\n'
    record += 'run_note_nonce_queue_lifetime = "5m"\n'
    record += 'run_note_resend_window_rule = "Keep the resend window longer than the node nonce queue lifetime; held-send replay cases use 360 seconds for the five-minute queue, and the expiry case uses one second."\n'
    notes = [
        'human send ended absent: resend window elapsed; the nonce is free and the send is no longer replayed.',
        'human send ended absent: recovery evidence missing; the row names missing nonce or signed evidence and is no longer selected.',
        'human send reconciliation node call timed out; the signed row is retained for a later pass.',
        'human send reconciliation row limit reached; the pass selected at most the configured number of signed rows.',
        'wallet approval recovery store is missing; apply migration 023_wallet_approval_recovery_phases.sql; signing cannot start without the recovery store.',
    ]
    for index, note in enumerate(notes, 1):
        record += 'run_note_log_' + str(index) + ' = ' + json.dumps(note) + '\n'
    Path(os.environ['NONCE_GAP_RECORD']).write_text(record)
    public = root / 'spec/layerx-merge/programme/records/services/wallet/gateway/22.44.338.kvx'
    public.parent.mkdir(parents=True, exist_ok=True)
    public.write_text(record)
finally:
    for fixture in reversed(fixtures):
        fixture.cleanup()
    print('Private chain evidence: ' + str(run), flush=True)
PY
