import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { Pool } from 'pg';
import { keccak256, type Hex } from 'viem';
import { env, EnvSchema } from '../src/env.js';
import { ApprovalRecovery, type RecoveryEntry } from '../src/routes/approvalRecovery.js';
import { HumanSendRecovery } from '../src/routes/humanSendRecovery.js';
import { BROADCAST_GRACE_MS } from '../src/chain.js';
import { openSendHarness, type SendHarness, type SendWallet } from './support/send-harness.js';
import { deferred, PendingRefusingNode } from './support/pending-refusing-node.js';

const node = new PendingRefusingNode();
let harness: SendHarness;
let recovery: HumanSendRecovery;
let store: ApprovalRecovery;
const recipient = '0x000000000000000000000000000000000000c0de';
const migration = readFileSync(
  new URL('../migrations/023_wallet_approval_recovery_phases.sql', import.meta.url),
  'utf8'
);
const tx = {
  to: recipient,
  value: '0',
  gas: '21000',
  maxFeePerGas: '2000000000',
  maxPriorityFeePerGas: '1000000000',
};

beforeAll(async () => {
  await node.start();
  harness = await openSendHarness(node.rpc);
  recovery = new HumanSendRecovery(harness.app, harness.pool, node.rpc);
  store = new ApprovalRecovery(harness.pool);
}, 120_000);

beforeEach(async () => {
  await harness.pool.query(
    'truncate wallet_approval_recovery, nonce_allocations, nonce_outstanding, wallets, rate_limit_windows, signing_audit cascade'
  );
  node.calls.length = 0;
  node.latest.clear();
  node.dropBroadcast = true;
  node.broadcastRefusal = undefined;
  node.failReceipts = false;
  node.beforeCall = undefined;
  env.SEND_RESEND_WINDOW_SECONDS = 120;
  env.SEND_RECONCILE_MAX_ROWS = 200;
  env.RPC_TIMEOUT_MS = 1000;
});

afterAll(async () => {
  await harness?.stop();
  await node.stop();
  expect(node.errors).toEqual([]);
}, 120_000);

async function unknown(wallet?: SendWallet) {
  wallet ??= await harness.wallet();
  node.chain.balances.set(wallet.account.address.toLowerCase(), 10n ** 22n);
  const response = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: wallet.headers,
    payload: { tx },
  });
  expect(response.statusCode).toBe(202);
  expect(response.json()).toMatchObject({ error: 'outcome_unknown', nonce: 0 });
  const hash = response.json().tx_hash as Hex;
  const result = await harness.pool.query<RecoveryEntry>(
    "select * from wallet_approval_recovery where domain='human' and binding=$1",
    [hash]
  );
  expect(result.rows).toHaveLength(1);
  return { wallet, hash, entry: result.rows[0]! };
}

async function current(id: string) {
  return (await store.read('human', id))!;
}

async function age(id: string, seconds = 121) {
  await harness.pool.query(
    "update wallet_approval_recovery set signed_at=now()-make_interval(secs=>$2::double precision) where domain='human' and approval_id=$1",
    [id, seconds]
  );
}

async function outstanding(wallet: SendWallet) {
  return (
    await harness.pool.query('select nonce from nonce_outstanding where address=$1', [
      wallet.account.address.toLowerCase(),
    ])
  ).rows;
}

async function row_past_the_window_ends_absent_with_its_nonce_free_and_is_never_sent_again() {
  const { wallet, hash, entry } = await unknown();
  await age(entry.approval_id);
  const signedAt = (await current(entry.approval_id)).signed_at;
  await store.save({ ...(await current(entry.approval_id)), evidence: { ...entry.evidence } });
  expect((await current(entry.approval_id)).signed_at).toEqual(signedAt);
  await harness.pool.query(
    'update nonce_outstanding set created_at=now()-make_interval(secs=>$2::double precision/1000) where address=$1',
    [wallet.account.address.toLowerCase(), BROADCAST_GRACE_MS + 1000]
  );
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(1);
  const before = node.sentHashes.length;
  await recovery.reconcile();
  expect((await current(entry.approval_id)).phase).toBe('absent');
  expect(await outstanding(wallet)).toEqual([]);
  expect(await recovery.outcome(hash, wallet.subject)).toMatchObject({
    status: 'not_found_final',
    nonce_free: true,
  });
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(0);
  await harness.restart();
  await recovery.reconcile();
  expect(node.sentHashes.length).toBe(before);
}

async function seedSignedRows(count: number) {
  const wallet = await harness.wallet();
  const rows = [];
  for (let nonce = 0; nonce < count; nonce++) {
    const raw = await wallet.account.signTransaction({
      type: 'eip1559',
      chainId: 125,
      nonce,
      to: recipient,
      value: 0n,
      gas: 21000n,
      maxFeePerGas: 2000000000n,
      maxPriorityFeePerGas: 1000000000n,
    });
    rows.push({ request: randomUUID(), hash: keccak256(raw), raw, nonce });
  }
  await harness.pool.query(
    `with input as (
    select * from jsonb_to_recordset($1::jsonb) as x(request text, hash text, raw text, nonce bigint)
  ), signatures as (
    insert into wallet_signatures(user_id,wallet_id,address,kind,value_wei,chain_id,request_hash,tx_hash)
    select $2,$3,$4,'transaction',0,125,request,hash from input returning id,request_hash
  ), reservations as (
    insert into wallet_signature_reservations(wallet_id,kind,request_hash,operation_hash,signature_id,signed_evidence,tx_hash)
    select $3,'transaction',i.request,i.hash,s.id,i.raw,i.hash from input i join signatures s on s.request_hash=i.request
    returning signature_id,tx_hash
  ) insert into wallet_approval_recovery(domain,approval_id,binding,phase,evidence,signed_at)
    select 'human',r.signature_id::text,r.tx_hash,'signed',
      jsonb_build_object('signature_id',r.signature_id::text,'tx_hash',r.tx_hash,'nonce',i.nonce,'address',$4::text),
      now()-interval '121 seconds' + i.nonce*interval '1 microsecond'
    from reservations r join input i on i.hash=r.tx_hash`,
    [JSON.stringify(rows), wallet.subject, wallet.id, wallet.account.address.toLowerCase()]
  );
  return wallet;
}

async function start_with_five_thousand_old_signed_rows_sends_nothing() {
  await seedSignedRows(5000);
  expect(
    (
      await harness.pool.query(
        "select count(*)::int as count from wallet_approval_recovery where phase='signed'"
      )
    ).rows[0].count
  ).toBe(5000);
  await harness.restart();
  await harness.app.listen({ host: '127.0.0.1', port: 0 });
  try {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const ended = await harness.pool.query(
        "select count(*)::int as count from wallet_approval_recovery where phase='absent'"
      );
      if (ended.rows[0].count === 200) break;
      if (Date.now() >= deadline) throw new Error('the bounded startup pass did not finish');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    await harness.restart();
  }
  expect(node.sentHashes).toHaveLength(0);
  expect(
    (
      await harness.pool.query(
        "select count(*)::int as count from wallet_approval_recovery where phase='absent'"
      )
    ).rows[0].count
  ).toBe(200);
  expect(node.calls.filter((call) => call.method === 'eth_getTransactionReceipt')).toHaveLength(
    200
  );
  expect(node.calls.some((call) => call.params.includes('pending'))).toBe(false);
}

async function outcome_is_decided_by_receipt_and_count_without_a_block_search() {
  const { wallet, hash, entry } = await unknown();
  node.dropBroadcast = false;
  const raw = (
    await harness.pool.query<{ signed_evidence: Hex }>(
      'select signed_evidence from wallet_signature_reservations where signature_id=$1',
      [entry.approval_id]
    )
  ).rows[0]!.signed_evidence;
  await node.rpc.sendRawTransaction(raw);
  node.calls.length = 0;
  await recovery.reconcile();
  expect((await current(entry.approval_id)).phase).toBe('settled');
  expect(node.calls.map((call) => call.method)).toEqual(['eth_getTransactionReceipt']);
  node.dropBroadcast = true;
  const other = await unknown();
  const replacement = await other.wallet.account.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce: 0,
    to: recipient,
    value: 17n,
    gas: 21000n,
    maxFeePerGas: 2000000000n,
    maxPriorityFeePerGas: 1000000000n,
  });
  node.dropBroadcast = false;
  await node.rpc.sendRawTransaction(replacement);
  node.dropBroadcast = true;
  node.calls.length = 0;
  await recovery.reconcile();
  expect((await current(other.entry.approval_id)).phase).toBe('replaced');
  expect(node.calls.map((call) => call.method)).toEqual([
    'eth_getTransactionReceipt',
    'eth_getTransactionCount',
    'eth_getTransactionReceipt',
  ]);
  const outcome = await recovery.outcome(other.hash, other.wallet.subject);
  expect(outcome).toMatchObject({ status: 'replaced', nonce_free: false });
  expect(outcome).not.toHaveProperty('replacement_tx_hash');
  expect(await recovery.outcome(hash, wallet.subject)).toMatchObject({ status: 'mined' });
  expect(node.calls.some((call) => call.params.includes('pending'))).toBe(false);
}

async function gateway_is_ready_before_the_reconcile_pass_ends() {
  await unknown();
  const entered = deferred();
  const release = deferred();
  const ended = deferred();
  node.beforeCall = async (call) => {
    if (call.method === 'eth_getTransactionReceipt') {
      entered.resolve();
      await release.promise;
      ended.resolve();
    }
  };
  try {
    await harness.app.listen({ host: '127.0.0.1', port: 0 });
    await entered.promise;
    await harness.app.ready();
    const user = await harness.wallet();
    const answer = await fetch(harness.app.listeningOrigin + '/v1/wallet/sign-message', {
      method: 'POST',
      headers: { ...user.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'ready' }),
      signal: AbortSignal.timeout(500),
    });
    expect(answer.status).toBe(200);
    let complete = false;
    void ended.promise.then(() => {
      complete = true;
    });
    await Promise.resolve();
    expect(complete).toBe(false);
  } finally {
    release.resolve();
    await harness.restart();
    node.beforeCall = undefined;
  }
}

async function pass_reads_a_bounded_number_of_rows_of_unknown_outcome_only() {
  const parsed = EnvSchema.parse(process.env);
  expect(parsed.SEND_RESEND_WINDOW_SECONDS).toBe(120);
  expect(parsed.SEND_RECONCILE_MAX_ROWS).toBe(200);
  await seedSignedRows(205);
  await harness.pool.query(
    "insert into wallet_approval_recovery(domain,approval_id,binding,phase,evidence) select 'human','terminal-'||n,'terminal-'||n,'settled','{}'::jsonb from generate_series(1,250) n"
  );
  await recovery.reconcile();
  expect(node.calls.filter((call) => call.method === 'eth_getTransactionReceipt')).toHaveLength(
    200
  );
  expect(
    (
      await harness.pool.query(
        'select phase,count(*)::int as count from wallet_approval_recovery group by phase order by phase'
      )
    ).rows
  ).toEqual([
    { phase: 'absent', count: 200 },
    { phase: 'settled', count: 250 },
    { phase: 'signed', count: 5 },
  ]);
  expect(
    harness.logs.some((line) => line.includes('human send reconciliation row limit reached'))
  ).toBe(true);
}

async function node_call_of_the_pass_ends_at_its_time_limit() {
  const { entry } = await unknown();
  await age(entry.approval_id);
  env.RPC_TIMEOUT_MS = 80;
  const release = deferred();
  const entered = deferred();
  node.beforeCall = async (call) => {
    if (call.method === 'eth_getTransactionReceipt') {
      entered.resolve();
      await release.promise;
    }
  };
  try {
    const began = performance.now();
    const pass = recovery.reconcile();
    await entered.promise;
    await pass;
    expect(performance.now() - began).toBeLessThan(400);
    expect((await current(entry.approval_id)).phase).toBe('signed');
    expect(
      harness.logs.filter(
        (line) => line.includes(entry.approval_id) && line.includes('node call timed out')
      )
    ).toHaveLength(1);
  } finally {
    release.resolve();
  }
}

async function nonce_lock_is_not_held_across_a_node_call() {
  const { wallet, entry } = await unknown();
  const entered = deferred();
  const release = deferred();
  node.beforeCall = async (call) => {
    if (call.method === 'eth_getTransactionReceipt') {
      entered.resolve();
      await release.promise;
    }
  };
  const pass = recovery.reconcile();
  try {
    await entered.promise;
    const result = await harness.nonces.withSigningSession(
      wallet.account.address,
      async (lease) => {
        expect(await lease.peek()).toBe(1);
        return 'available';
      }
    );
    expect(result).toBe('available');
    expect((await current(entry.approval_id)).phase).toBe('signed');
  } finally {
    release.resolve();
    await pass;
  }
}

async function row_without_nonce_and_bytes_is_marked_and_skipped() {
  const { entry } = await unknown();
  await harness.pool.query(
    'update wallet_signature_reservations set signed_evidence=null where signature_id=$1',
    [entry.approval_id]
  );
  await harness.pool.query(
    "update wallet_approval_recovery set evidence=evidence-'nonce' where approval_id=$1",
    [entry.approval_id]
  );
  node.calls.length = 0;
  await recovery.reconcile();
  expect(await current(entry.approval_id)).toMatchObject({
    phase: 'absent',
    evidence: { missing: ['nonce', 'signed_evidence'] },
  });
  expect(node.calls).toEqual([]);
  await recovery.reconcile();
  expect(node.calls).toEqual([]);
  expect(harness.logs.some((line) => line.includes('recovery evidence missing'))).toBe(true);
}

async function one_row_warns_at_most_once_in_ten_minutes() {
  const { entry } = await unknown();
  node.failReceipts = true;
  const logs = () =>
    harness.logs.filter(
      (line) =>
        line.includes(`"signature":"${entry.approval_id}"`) &&
        line.includes('reconciliation deferred')
    );
  await recovery.reconcile();
  await new HumanSendRecovery(harness.app, harness.pool, node.rpc).reconcile();
  expect(logs()).toHaveLength(1);
  await harness.pool.query(
    "update wallet_approval_recovery set last_warning_at=now()-interval '599 seconds' where approval_id=$1",
    [entry.approval_id]
  );
  await recovery.reconcile();
  expect(logs()).toHaveLength(1);
  await harness.pool.query(
    "update wallet_approval_recovery set last_warning_at=now()-interval '601 seconds' where approval_id=$1",
    [entry.approval_id]
  );
  await recovery.reconcile();
  expect(logs()).toHaveLength(2);
}

async function signed_bytes_are_read_from_the_reservation_store_alone() {
  const { entry, hash } = await unknown();
  expect(entry.evidence).not.toHaveProperty('raw');
  const found = await harness.pool.query<{ signed_evidence: Hex }>(
    'select signed_evidence from wallet_signature_reservations where signature_id=$1',
    [entry.approval_id]
  );
  expect(keccak256(found.rows[0]!.signed_evidence) === hash).toBe(true);
  const before = node.sentHashes.length;
  await recovery.reconcile();
  expect(node.sentHashes.slice(before)).toEqual([hash]);
  await harness.pool.query(
    'update wallet_signature_reservations set signed_evidence=null where signature_id=$1',
    [entry.approval_id]
  );
  await recovery.reconcile();
  expect(node.sentHashes.slice(before)).toEqual([hash]);
  expect((await current(entry.approval_id)).phase).toBe('signed');
}

async function phase_check_of_the_recovery_store_comes_from_the_migration() {
  const { entry } = await unknown();
  const legacyRaw = (
    await harness.pool.query<{ signed_evidence: Hex }>(
      'select signed_evidence from wallet_signature_reservations where signature_id=$1',
      [entry.approval_id]
    )
  ).rows[0]!.signed_evidence;
  await harness.pool.query(
    "update wallet_approval_recovery set evidence=evidence||jsonb_build_object('raw',$2::text) where approval_id=$1",
    [entry.approval_id, legacyRaw]
  );
  await harness.pool
    .query(`alter table wallet_approval_recovery drop constraint wallet_approval_recovery_phase_check,
    add constraint wallet_approval_recovery_phase_check check(phase in ('attempting','signed','refused','settled','rejected'))`);
  await harness.pool.query(migration);
  expect((await current(entry.approval_id)).evidence).not.toHaveProperty('raw');
  for (const phase of [
    'attempting',
    'signed',
    'refused',
    'settled',
    'rejected',
    'absent',
    'replaced',
  ] as const) {
    await store.save({
      domain: 'human',
      approval_id: 'phase-' + phase,
      binding: phase,
      phase,
      evidence: {},
    });
  }
  await expect(
    harness.pool.query(
      "insert into wallet_approval_recovery values ('human','invalid','invalid','unrecognized','{}',now(),null,null)"
    )
  ).rejects.toMatchObject({ code: '23514' });
  const schema = (
    await harness.pool.query(
      "select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='wallet_approval_recovery'::regclass and conname='wallet_approval_recovery_phase_check'"
    )
  ).rows;
  await store.initialize();
  expect(
    (
      await harness.pool.query(
        "select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='wallet_approval_recovery'::regclass and conname='wallet_approval_recovery_phase_check'"
      )
    ).rows
  ).toEqual(schema);
}

async function initialize_changes_nothing_in_the_schema() {
  await unknown();
  const readSchema = () =>
    harness.pool.query(
      "select c.oid,c.relfilenode,a.attname,a.atttypid from pg_class c join pg_attribute a on a.attrelid=c.oid where c.relnamespace='public'::regnamespace order by c.oid,a.attnum"
    );
  const before = (await readSchema()).rows;
  await store.initialize();
  expect((await readSchema()).rows).toEqual(before);
  const readOnly = new Pool({
    connectionString: env.DATABASE_URL,
    options: '-c default_transaction_read_only=on',
  });
  try {
    await new ApprovalRecovery(readOnly).initialize();
  } finally {
    await readOnly.end();
  }
  await harness.pool.query('alter table wallet_approval_recovery rename to retained_recovery');
  try {
    await expect(store.initialize()).rejects.toThrow(
      'wallet approval recovery store is missing; apply migration 023_wallet_approval_recovery_phases.sql'
    );
    expect(
      (await harness.pool.query("select to_regclass('wallet_approval_recovery') as store")).rows[0]
        .store
    ).toBeNull();
  } finally {
    await harness.pool.query('alter table retained_recovery rename to wallet_approval_recovery');
  }
}

test(
  row_past_the_window_ends_absent_with_its_nonce_free_and_is_never_sent_again.name,
  row_past_the_window_ends_absent_with_its_nonce_free_and_is_never_sent_again
);
test(
  start_with_five_thousand_old_signed_rows_sends_nothing.name,
  start_with_five_thousand_old_signed_rows_sends_nothing,
  120_000
);
test(
  outcome_is_decided_by_receipt_and_count_without_a_block_search.name,
  outcome_is_decided_by_receipt_and_count_without_a_block_search
);
test(
  gateway_is_ready_before_the_reconcile_pass_ends.name,
  gateway_is_ready_before_the_reconcile_pass_ends
);
test(
  pass_reads_a_bounded_number_of_rows_of_unknown_outcome_only.name,
  pass_reads_a_bounded_number_of_rows_of_unknown_outcome_only,
  30_000
);
test(
  node_call_of_the_pass_ends_at_its_time_limit.name,
  node_call_of_the_pass_ends_at_its_time_limit
);
test(nonce_lock_is_not_held_across_a_node_call.name, nonce_lock_is_not_held_across_a_node_call);
test(
  row_without_nonce_and_bytes_is_marked_and_skipped.name,
  row_without_nonce_and_bytes_is_marked_and_skipped
);
test(one_row_warns_at_most_once_in_ten_minutes.name, one_row_warns_at_most_once_in_ten_minutes);
test(
  signed_bytes_are_read_from_the_reservation_store_alone.name,
  signed_bytes_are_read_from_the_reservation_store_alone
);
test(
  phase_check_of_the_recovery_store_comes_from_the_migration.name,
  phase_check_of_the_recovery_store_comes_from_the_migration
);
test(initialize_changes_nothing_in_the_schema.name, initialize_changes_nothing_in_the_schema);
