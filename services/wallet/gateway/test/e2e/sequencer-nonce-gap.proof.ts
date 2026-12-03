import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fromRlp, keccak256, parseTransaction, sliceHex, type Hex } from 'viem';
import { PendingReadRefusedError, RpcPool, TransactionHeldError } from '../../src/rpc/pool.js';
import { BROADCAST_GRACE_MS } from '../../src/chain.js';
import { openSendHarness, type SendHarness, type SendWallet } from '../support/send-harness.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const node = required('NONCE_GAP_RPC');
const member = required('NONCE_GAP_MEMBER_RPC');
const directory = required('NONCE_GAP_RUN');
for (const endpoint of [node, member]) {
  const url = new URL(endpoint);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.protocol, 'http:');
}
const accounts = JSON.parse(readFileSync(join(directory, 'accounts.json'), 'utf8')) as {
  privateKey: Hex;
  address: Hex;
}[];
const recipient = '0x000000000000000000000000000000000000c0de';
const retainedSecrets = new Set<string>();
const relayErrors: unknown[] = [];
const broadcasts: Hex[] = [];
let dropBroadcast = false;
let latestBlock: { address: string; block: Hex } | undefined;
let relayUrl: string;
let pendingRefusals = 0;
let broadcastDelayMs = 0;
let server: Server;
let rpc: RpcPool;
let harness: SendHarness;
let fees: { maxFeePerGas: string; maxPriorityFeePerGas: string };

async function request<T>(endpoint: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { result: T; error?: { code: number; message: string } };
  if (body.error) throw new Error(`RPC ${method}: ${body.error.code} ${body.error.message}`);
  return body.result;
}

async function waitFor<T>(read: () => Promise<T | null>, description: string): Promise<T> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result !== null) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out awaiting ${description}`);
}

async function mined(hash: Hex, endpoint = node) {
  return waitFor(
    () =>
      request<{ transactionHash: Hex; status: Hex } | null>(endpoint, 'eth_getTransactionReceipt', [
        hash,
      ]),
    'transaction receipt'
  );
}

function tx(value: string, nonce?: number) {
  return { to: recipient, value, gas: '21000', ...fees, ...(nonce === undefined ? {} : { nonce }) };
}

async function send(wallet: SendWallet, value: string, nonce?: number, key?: string) {
  return harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: { ...wallet.headers, ...(key ? { 'idempotency-key': key } : {}) },
    payload: { tx: tx(value, nonce) },
  });
}

async function signed(wallet: SendWallet, nonce: number, value = 0n): Promise<Hex> {
  const raw = await wallet.account.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce,
    to: recipient,
    value,
    gas: 21_000n,
    maxFeePerGas: BigInt(fees.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
  });
  retainedSecrets.add(raw.slice(2));
  return raw;
}

async function journal(hash: Hex) {
  const found = await harness.pool.query<{
    phase: string;
    signed_evidence: Hex | null;
    evidence: {
      tx_hash: Hex;
      nonce: number;
    };
  }>(
    `select j.phase,j.evidence,r.signed_evidence from wallet_approval_recovery j
     left join wallet_signature_reservations r on r.signature_id::text=j.approval_id
     where j.domain='human' and j.binding=$1`,
    [hash]
  );
  const entry = found.rows[0];
  assert.ok(entry, 'the send has durable recovery evidence');
  if (entry.signed_evidence) retainedSecrets.add(entry.signed_evidence.slice(2));
  return entry;
}

async function noSignatureOrReservation(wallet: SendWallet): Promise<void> {
  expect(
    (await harness.pool.query('select id from wallet_signatures where wallet_id=$1', [wallet.id]))
      .rows
  ).toEqual([]);
  expect(
    (
      await harness.pool.query(
        'select signature_id from wallet_signature_reservations where wallet_id=$1',
        [wallet.id]
      )
    ).rows
  ).toEqual([]);
  expect(
    (
      await harness.pool.query('select nonce from nonce_outstanding where address=$1', [
        wallet.account.address.toLowerCase(),
      ])
    ).rows
  ).toEqual([]);
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      const call = JSON.parse(body.toString('utf8')) as {
        id: number;
        method: string;
        params: unknown[];
      };
      if (call.params.includes('pending')) {
        pendingRefusals++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: call.id,
            error: { code: -32000, message: 'pending served by sequencer' },
          })
        );
        return;
      }
      if (
        call.method === 'eth_getTransactionCount' &&
        latestBlock &&
        String(call.params[0]).toLowerCase() === latestBlock.address &&
        call.params[1] === 'latest'
      )
        call.params[1] = latestBlock.block;

      if (call.method === 'eth_sendRawTransaction') {
        const raw = call.params[0] as Hex;
        broadcasts.push(raw);
        retainedSecrets.add(raw.slice(2));
        if (broadcastDelayMs) await new Promise((resolve) => setTimeout(resolve, broadcastDelayMs));
        if (dropBroadcast) {
          req.socket.destroy();
          return;
        }
      }
      const upstream = await fetch(node, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(call),
        signal: AbortSignal.timeout(8_000),
      });
      res.writeHead(upstream.status, { 'content-type': 'application/json' });
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      relayErrors.push(error);
      res.destroy();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  relayUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rpc = new RpcPool({
    urls: [relayUrl],
    sequencerUrl: relayUrl,
    chainId: 125,
    lagThresholdBlocks: 20,
    timeoutMs: 2_000,
    healthIntervalMs: 60_000,
  });
  const price = BigInt(await request<Hex>(node, 'eth_gasPrice', []));
  fees = {
    maxFeePerGas: String(price * 2n > 10n ** 12n ? price * 2n : 10n ** 12n),
    maxPriorityFeePerGas: '0',
  };
  const { env } = await import('../../src/env.js');
  env.SEND_RESEND_WINDOW_SECONDS = 360;
  harness = await openSendHarness(rpc);
}, 120_000);

afterAll(async () => {
  await harness?.stop();
  rpc?.stop();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
  writeFileSync(join(directory, 'retained-secrets.json'), JSON.stringify([...retainedSecrets]), {
    mode: 0o600,
  });
  expect(relayErrors).toEqual([]);
}, 120_000);

async function hold(wallet: SendWallet) {
  const reserve = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/sign',
    headers: wallet.headers,
    payload: { tx: tx('0') },
  });
  expect(reserve.statusCode).toBe(200);
  const lower = reserve.json().signed_tx as Hex;
  retainedSecrets.add(lower.slice(2));
  expect(parseTransaction(lower).nonce).toBe(0);
  const answer = await send(wallet, '17', undefined, wallet.id);
  expect(answer.statusCode).toBe(202);
  expect(answer.json()).toMatchObject({ status: 'held', nonce: 1, retry: 'poll_receipt' });
  const hash = answer.json().tx_hash as Hex;
  expect((await journal(hash)).phase).toBe('signed');
  expect(await rpc.sequencerReceipt(hash)).toMatchObject({ rung: 'submitted', txHash: hash });
  return { hash, lower, answer };
}

async function held_send_keeps_its_nonce_and_executes_after_the_gap_fills(): Promise<void> {
  const wallet = await harness.wallet(accounts[0]!.privateKey);
  const { hash } = await hold(wallet);
  await harness.pool.query(
    `update nonce_outstanding set created_at=now()-make_interval(secs => $2::double precision / 1000)
    where address=$1`,
    [wallet.account.address.toLowerCase(), BROADCAST_GRACE_MS + 1000]
  );
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(0);
  expect(
    (
      await harness.pool.query(
        'select nonce::text,tx_hash from nonce_outstanding where address=$1',
        [wallet.account.address.toLowerCase()]
      )
    ).rows
  ).toEqual([{ nonce: '1', tx_hash: hash }]);
  await harness.reconcile();
  expect((await journal(hash)).phase).toBe('signed');
  expect(await rpc.sequencerReceipt(hash)).toMatchObject({ rung: 'submitted' });
  const gap = await send(wallet, '19');
  expect(gap.statusCode).toBe(200);
  expect((await mined(hash)).status).toBe('0x1');
  const gapReceipt = await request<{ blockNumber: Hex }>(node, 'eth_getTransactionReceipt', [
    gap.json().tx_hash,
  ]);
  const heldReceipt = await request<{ blockNumber: Hex }>(node, 'eth_getTransactionReceipt', [
    hash,
  ]);
  expect(heldReceipt.blockNumber).toBe(gapReceipt.blockNumber);
  expect(await rpc.getTransactionCount(wallet.account.address)).toBe(2);
  await harness.reconcile();
  expect((await journal(hash)).phase).toBe('settled');
}

async function gateway_nonce_ahead_of_sequencer_reissues_the_missing_nonce(): Promise<void> {
  const wallet = await harness.wallet(accounts[1]!.privateKey);
  await harness.pool.query(
    `insert into nonce_allocations(address,chain_id,next_nonce,latest_seen,needs_reconcile)
    values($1,125,7,7,true)`,
    [wallet.account.address.toLowerCase()]
  );
  expect(await rpc.getTransactionCount(wallet.account.address)).toBe(0);
  const answer = await send(wallet, '23');
  expect(answer.statusCode).toBe(200);
  const entry = await journal(answer.json().tx_hash as Hex);
  expect(entry.evidence.nonce).toBe(0);
  expect((await mined(answer.json().tx_hash)).status).toBe('0x1');
}

async function member_known_unsequenced_nonce_is_released_after_grace(): Promise<void> {
  const wallet = await harness.wallet(accounts[2]!.privateKey);
  const raw = await signed(wallet, 0, 29n);
  const hash = keccak256(raw);
  expect(await request<Hex>(member, 'eth_sendRawTransaction', [raw])).toBe(hash);
  expect((await mined(hash, member)).status).toBe('0x1');
  expect(await rpc.lookupTransaction(hash, member)).toMatchObject({ known: true, unreachable: [] });
  expect(await rpc.lookupSequencerTransaction(hash)).toMatchObject({
    known: false,
    unreachable: [],
  });
  await harness.nonces.withSigningSession(wallet.account.address, (lease) =>
    lease.track(0, hash, member)
  );
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(1);
  await harness.pool.query(
    `update nonce_outstanding set created_at=now()-make_interval(secs => $2::double precision / 1000)
    where address=$1`,
    [wallet.account.address.toLowerCase(), BROADCAST_GRACE_MS + 1000]
  );
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(0);
  expect(
    (
      await harness.pool.query('select nonce from nonce_outstanding where address=$1', [
        wallet.account.address.toLowerCase(),
      ])
    ).rows
  ).toEqual([]);
  expect(await rpc.lookupTransaction(hash, member)).toMatchObject({ known: true });
}

async function supplied_nonce_above_the_lowest_free_nonce_is_refused_before_signing(): Promise<void> {
  const wallet = await harness.wallet(accounts[3]!.privateKey);
  const before = broadcasts.length;
  const answer = await send(wallet, '31', 1);
  expect(answer.statusCode).toBe(409);
  expect(answer.json()).toMatchObject({
    error: 'nonce_gap',
    expected_nonce: 0,
    supplied_nonce: 1,
    message: 'The supplied nonce is above the next available nonce.',
  });
  expect(broadcasts.length).toBe(before);
  await noSignatureOrReservation(wallet);
  expect(await rpc.getTransactionCount(wallet.account.address)).toBe(0);
  const outstanding = keccak256(await signed(wallet, 0));
  await harness.nonces.withSigningSession(wallet.account.address, (lease) =>
    lease.track(0, outstanding, null)
  );
  const further = await send(wallet, '37', 2);
  expect(further.statusCode).toBe(409);
  expect(further.json()).toMatchObject({
    error: 'nonce_gap',
    expected_nonce: 1,
    supplied_nonce: 2,
  });
  expect(broadcasts.length).toBe(before);
  expect(
    (await harness.pool.query('select id from wallet_signatures where wallet_id=$1', [wallet.id]))
      .rows
  ).toEqual([]);
  await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.release(0));
}

async function supplied_nonce_below_the_chain_count_is_refused_as_used(): Promise<void> {
  const wallet = await harness.wallet(accounts[4]!.privateKey);
  const raw = await signed(wallet, 0);
  const hash = await rpc.sendRawTransaction(raw);
  expect((await mined(hash)).status).toBe('0x1');
  const before = broadcasts.length;
  const answer = await send(wallet, '41', 0);
  expect(answer.statusCode).toBe(409);
  expect(answer.json()).toMatchObject({
    error: 'nonce_used',
    expected_nonce: 1,
    message: 'The supplied nonce has already been used.',
  });
  expect(broadcasts.length).toBe(before);
  await noSignatureOrReservation(wallet);
}

async function held_send_is_an_outcome_and_its_repeat_answers_with_the_first_hash(): Promise<void> {
  const wallet = await harness.wallet(accounts[5]!.privateKey);
  const { hash, lower } = await hold(wallet);
  const before = broadcasts.length;
  const repeat = await send(wallet, '17', undefined, wallet.id);
  expect(repeat.statusCode).toBe(202);
  expect(repeat.json()).toMatchObject({
    status: 'held',
    tx_hash: hash,
    nonce: 1,
    retry: 'poll_receipt',
  });
  expect(broadcasts.length).toBe(before);
  const entry = await journal(hash);
  assert.ok(entry.signed_evidence);
  await expect(rpc.sendRawTransactionVia(entry.signed_evidence)).rejects.toBeInstanceOf(
    TransactionHeldError
  );
  const count = await harness.pool.query<{ count: string }>(
    'select count(*)::text from wallet_signatures where wallet_id=$1',
    [wallet.id]
  );
  expect(count.rows[0]!.count).toBe('2');
  expect((await journal(hash)).phase).toBe('signed');
  await harness.restart();
  const reopened = await send(wallet, '17', undefined, wallet.id);
  expect(reopened.statusCode).toBe(202);
  expect(reopened.json()).toMatchObject({ status: 'held', tx_hash: hash });
  await rpc.sendRawTransaction(lower);
  expect((await mined(hash)).status).toBe('0x1');
}

async function unknown_outcome_keeps_the_signed_bytes_and_ends_absent_with_the_nonce_free(): Promise<void> {
  const wallet = await harness.wallet(accounts[9]!.privateKey);
  expect(await request<Hex>(node, 'eth_getBalance', [wallet.account.address, 'latest'])).toBe(
    '0x0'
  );
  dropBroadcast = true;
  const answer = await send(wallet, '0', 0);
  expect(answer.statusCode).toBe(202);
  expect(answer.json()).toMatchObject({
    error: 'outcome_unknown',
    nonce: 0,
    retry: 'poll_receipt',
    poll: 'eth_getTransactionReceipt',
    must_not_resubmit: true,
  });
  const hash = answer.json().tx_hash as Hex;
  expect(answer.json().outcome_url).toBe(`/v1/wallet/send/${hash}`);
  const entry = await journal(hash);
  expect(entry.phase).toBe('signed');
  assert.ok(entry.signed_evidence);
  assert.equal(keccak256(entry.signed_evidence), hash);
  expect(parseTransaction(entry.signed_evidence).type).toBe('eip1559');
  const fields = fromRlp(sliceHex(entry.signed_evidence, 1), 'hex');
  assert.ok(Array.isArray(fields));
  expect(fields[6]).toBe('0x');
  const pending = await harness.app.inject({
    method: 'GET',
    url: answer.json().outcome_url,
    headers: wallet.headers,
  });
  expect(pending.statusCode).toBe(200);
  expect(pending.json()).toMatchObject({ status: 'pending', tx_hash: hash, nonce_free: false });
  await harness.reconcile();
  expect(broadcasts.filter((raw) => raw === entry.signed_evidence).length).toBeGreaterThanOrEqual(
    2
  );
  expect((await journal(hash)).phase).toBe('signed');
  await harness.pause();
  dropBroadcast = false;
  await expire(hash);
  await harness.resume();
  await harness.reconcile();
  expect((await journal(hash)).phase).toBe('absent');
  const final = await harness.app.inject({
    method: 'GET',
    url: answer.json().outcome_url,
    headers: wallet.headers,
  });
  expect(final.json()).toMatchObject({
    status: 'not_found_final',
    tx_hash: hash,
    nonce_free: true,
  });
  expect(
    (
      await harness.pool.query('select nonce from nonce_outstanding where address=$1', [
        wallet.account.address.toLowerCase(),
      ])
    ).rows
  ).toEqual([]);
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(0);
  const stranger = await harness.wallet();
  const privateOutcome = await harness.app.inject({
    method: 'GET',
    url: answer.json().outcome_url,
    headers: stranger.headers,
  });
  expect(privateOutcome.statusCode).toBe(404);
  expect(privateOutcome.body).not.toContain(hash);
  const refusedWallet = await harness.wallet();
  const refused = await send(refusedWallet, '0', 0);
  expect(refused.statusCode).toBe(422);
  expect(refused.json()).toMatchObject({
    error: 'insufficient_funds',
    message: 'The wallet does not have enough funds to send this transaction.',
  });
  expect(refused.body).not.toContain('insufficient funds for');
  expect(refused.body).not.toContain('detail');
}

async function unknown_outcome_ends_replaced_when_another_hash_takes_the_nonce(): Promise<void> {
  const wallet = await harness.wallet(accounts[6]!.privateKey);
  dropBroadcast = true;
  const answer = await send(wallet, '43', 0);
  expect(answer.statusCode).toBe(202);
  expect(answer.json()).toMatchObject({ error: 'outcome_unknown', nonce: 0 });
  const hash = answer.json().tx_hash as Hex;
  const entry = await journal(hash);
  assert.ok(entry.signed_evidence);
  expect(entry.phase).toBe('signed');
  await harness.pause();
  const otherRaw = await signed(wallet, 0, 47n);
  const otherHash = keccak256(otherRaw);
  assert.notEqual(otherHash, hash);
  expect(await request<Hex>(node, 'eth_sendRawTransaction', [otherRaw])).toBe(otherHash);
  expect((await mined(otherHash)).status).toBe('0x1');
  dropBroadcast = false;
  await harness.resume();
  await harness.reconcile();
  expect((await journal(hash)).phase).toBe('replaced');
  const final = await harness.app.inject({
    method: 'GET',
    url: answer.json().outcome_url,
    headers: wallet.headers,
  });
  expect(final.json()).toMatchObject({
    status: 'replaced',
    tx_hash: hash,
    nonce_free: false,
  });
  expect(final.json()).not.toHaveProperty('replacement_tx_hash');
  expect(await request(node, 'eth_getTransactionReceipt', [hash])).toBeNull();
  expect(
    await harness.nonces.withSigningSession(wallet.account.address, (lease) => lease.peek())
  ).toBe(1);
}

async function expire(hash: Hex) {
  const { env } = await import('../../src/env.js');
  await harness.pool.query(
    "update wallet_approval_recovery set signed_at=now()-make_interval(secs=>$2::double precision) where domain='human' and binding=$1",
    [hash, env.SEND_RESEND_WINDOW_SECONDS + 1]
  );
}

async function proof_relay_refuses_the_pending_tag_as_a_node_does() {
  const before = pendingRefusals;
  await expect(
    rpc.request('eth_getTransactionCount', [accounts[0]!.address, 'pending'])
  ).rejects.toMatchObject({
    name: 'PendingReadRefusedError',
    code: -32000,
    message: 'pending served by sequencer',
  });
  await expect(
    rpc.request('eth_getCode', [accounts[0]!.address, 'pending'])
  ).rejects.toBeInstanceOf(PendingReadRefusedError);
  expect(pendingRefusals).toBe(before + 2);
  expect(await rpc.getTransactionCount(accounts[0]!.address)).toBeGreaterThanOrEqual(0);
}

async function two_hundred_supplied_sequential_nonces_are_accepted_and_mined() {
  const wallet = await harness.wallet(accounts[7]!.privateKey);
  const hashes: Hex[] = [];
  const pendingBefore = pendingRefusals;
  for (let nonce = 0; nonce < 200; nonce++) {
    const answer = await send(wallet, '0', nonce);
    expect(answer.statusCode).toBe(200);
    hashes.push(answer.json().tx_hash as Hex);
    expect((await journal(hashes[hashes.length - 1]!)).evidence.nonce).toBe(nonce);
    if (nonce < 199) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  for (const hash of hashes) expect((await mined(hash)).status).toBe('0x1');
  expect(new Set(hashes).size).toBe(200);
  expect(await rpc.getTransactionCount(wallet.account.address)).toBe(200);
  expect(pendingRefusals).toBe(pendingBefore);
  await harness.reconcile();
  const settled = await harness.pool.query<{ count: number }>(
    `select count(*)::int as count from wallet_approval_recovery r
     join wallet_signatures s on s.id::text=r.approval_id
     where r.domain='human' and r.phase='settled' and s.wallet_id=$1`,
    [wallet.id]
  );
  expect(settled.rows[0]!.count).toBe(200);
}

async function next_nonce_after_a_success_answer_is_accepted_before_latest_shows_it() {
  const wallet = await harness.wallet(accounts[8]!.privateKey);
  const block = await request<Hex>(node, 'eth_blockNumber', []);
  latestBlock = { address: wallet.account.address.toLowerCase(), block };
  try {
    const first = await send(wallet, '0', 0);
    expect(first.statusCode).toBe(200);
    expect(await rpc.getTransactionCount(wallet.account.address)).toBe(0);
    const second = await send(wallet, '0', 1);
    expect(second.statusCode).toBe(200);
    expect((await mined(first.json().tx_hash)).status).toBe('0x1');
    expect((await mined(second.json().tx_hash)).status).toBe('0x1');
    expect((await journal(first.json().tx_hash)).evidence.nonce).toBe(0);
    expect((await journal(second.json().tx_hash)).evidence.nonce).toBe(1);
  } finally {
    latestBlock = undefined;
  }
}

async function two_sends_fifty_milliseconds_apart_are_both_accepted_and_mined() {
  const wallet = await harness.wallet(accounts[10]!.privateKey);
  broadcastDelayMs = 200;
  try {
    let firstDone = false;
    const first = send(wallet, '0', 0).then((answer) => {
      firstDone = true;
      return answer;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(firstDone).toBe(false);
    const second = send(wallet, '0', 1);
    const answers = await Promise.all([first, second]);
    for (const answer of answers) {
      expect(answer.statusCode).toBe(200);
      expect((await mined(answer.json().tx_hash)).status).toBe('0x1');
    }
    expect((await journal(answers[0]!.json().tx_hash)).evidence.nonce).toBe(0);
    expect((await journal(answers[1]!.json().tx_hash)).evidence.nonce).toBe(1);
  } finally {
    broadcastDelayMs = 0;
  }
}

async function held_send_whose_gap_never_fills_ends_absent_and_is_never_sent_again() {
  const { env } = await import('../../src/env.js');
  const prior = env.SEND_RESEND_WINDOW_SECONDS;
  env.SEND_RESEND_WINDOW_SECONDS = 1;
  try {
    const wallet = await harness.wallet(accounts[11]!.privateKey);
    const { hash } = await hold(wallet);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await harness.reconcile();
    expect((await journal(hash)).phase).toBe('absent');
    const final = await harness.app.inject({
      method: 'GET',
      url: `/v1/wallet/send/${hash}`,
      headers: wallet.headers,
    });
    expect(final.json()).toMatchObject({ status: 'not_found_final', nonce_free: true });
    const sent = () => broadcasts.filter((raw) => keccak256(raw) === hash).length;
    const before = sent();
    await harness.reconcile();
    await harness.restart();
    await harness.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await harness.reconcile();
    expect(sent()).toBe(before);
    expect((await journal(hash)).phase).toBe('absent');
    expect(
      (
        await harness.pool.query(
          'select nonce from nonce_outstanding where address=$1 and nonce=1',
          [wallet.account.address.toLowerCase()]
        )
      ).rows
    ).toEqual([]);
  } finally {
    env.SEND_RESEND_WINDOW_SECONDS = prior;
  }
}

test(
  held_send_keeps_its_nonce_and_executes_after_the_gap_fills.name,
  held_send_keeps_its_nonce_and_executes_after_the_gap_fills
);
test(
  gateway_nonce_ahead_of_sequencer_reissues_the_missing_nonce.name,
  gateway_nonce_ahead_of_sequencer_reissues_the_missing_nonce
);
test(
  member_known_unsequenced_nonce_is_released_after_grace.name,
  member_known_unsequenced_nonce_is_released_after_grace
);
test(
  supplied_nonce_above_the_lowest_free_nonce_is_refused_before_signing.name,
  supplied_nonce_above_the_lowest_free_nonce_is_refused_before_signing
);
test(
  supplied_nonce_below_the_chain_count_is_refused_as_used.name,
  supplied_nonce_below_the_chain_count_is_refused_as_used
);
test(
  held_send_is_an_outcome_and_its_repeat_answers_with_the_first_hash.name,
  held_send_is_an_outcome_and_its_repeat_answers_with_the_first_hash
);
test(
  unknown_outcome_keeps_the_signed_bytes_and_ends_absent_with_the_nonce_free.name,
  unknown_outcome_keeps_the_signed_bytes_and_ends_absent_with_the_nonce_free
);
test(
  unknown_outcome_ends_replaced_when_another_hash_takes_the_nonce.name,
  unknown_outcome_ends_replaced_when_another_hash_takes_the_nonce
);

test(
  proof_relay_refuses_the_pending_tag_as_a_node_does.name,
  proof_relay_refuses_the_pending_tag_as_a_node_does
);
test(
  two_hundred_supplied_sequential_nonces_are_accepted_and_mined.name,
  two_hundred_supplied_sequential_nonces_are_accepted_and_mined,
  300_000
);
test(
  next_nonce_after_a_success_answer_is_accepted_before_latest_shows_it.name,
  next_nonce_after_a_success_answer_is_accepted_before_latest_shows_it
);
test(
  two_sends_fifty_milliseconds_apart_are_both_accepted_and_mined.name,
  two_sends_fifty_milliseconds_apart_are_both_accepted_and_mined
);
test(
  held_send_whose_gap_never_fills_ends_absent_and_is_never_sent_again.name,
  held_send_whose_gap_never_fills_ends_absent_and_is_never_sent_again
);
