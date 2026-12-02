import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { keccak256, parseTransaction, serializeTransaction, type Hex } from 'viem';
import { RpcPool } from '../../src/rpc/pool.js';
import { bindHumanSignatureReservation } from '../../src/db/signatureAccounting.js';
import { reserveHumanDailyValue } from '../../src/policy/index.js';
import { openSendHarness, type SendHarness, type SendWallet } from '../support/send-harness.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const node = required('SEND_IDEMPOTENCY_RPC');
const directory = required('SEND_IDEMPOTENCY_RUN');
const endpoint = new URL(node);
assert.equal(endpoint.hostname, '127.0.0.1');
assert.equal(endpoint.protocol, 'http:');
const accounts = JSON.parse(readFileSync(join(directory, 'accounts.json'), 'utf8')) as {
  privateKey: Hex;
  address: Hex;
}[];
const recipient = accounts[8]!.address;
const retainedSecrets = new Set(accounts.map((account) => account.privateKey.slice(2)));
let harness: SendHarness;
let rpc: RpcPool;
let gateway: string;
let fees: { maxFeePerGas: string; maxPriorityFeePerGas: string };

type Answer = { status: number; body: Record<string, unknown> };

async function request<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(node, {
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

async function mined(hash: Hex): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const receipt = await request<{ status: Hex; transactionHash: Hex } | null>(
      'eth_getTransactionReceipt',
      [hash]
    );
    if (receipt) {
      expect(receipt.transactionHash.toLowerCase()).toBe(hash.toLowerCase());
      expect(receipt.status).toBe('0x1');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out awaiting transaction receipt');
}

async function balance(): Promise<bigint> {
  return BigInt(await request<Hex>('eth_getBalance', [recipient, 'latest']));
}

function tx(value = '17', extra: Record<string, unknown> = {}) {
  return { to: recipient, value, gas: '21000', ...fees, ...extra };
}

async function post(
  wallet: SendWallet,
  transaction: Record<string, unknown>,
  key?: string,
  route = 'send'
): Promise<Answer> {
  const response = await fetch(`${gateway}/v1/wallet/${route}`, {
    method: 'POST',
    headers: {
      ...wallet.headers,
      'content-type': 'application/json',
      ...(key === undefined ? {} : { 'Idempotency-Key': key }),
    },
    body: JSON.stringify({ tx: transaction }),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function retained(wallet: SendWallet) {
  const result = await harness.pool.query<{
    signature_id: string;
    signed_evidence: Hex | null;
    tx_hash: Hex | null;
  }>(
    'select signature_id::text,signed_evidence,tx_hash from wallet_signature_reservations where wallet_id=$1 order by signature_id',
    [wallet.id]
  );
  for (const row of result.rows)
    if (row.signed_evidence) retainedSecrets.add(row.signed_evidence.slice(2));
  return result.rows;
}

async function restart(): Promise<void> {
  await harness.restart();
  gateway = await harness.app.listen({ host: '127.0.0.1', port: 0 });
}

beforeAll(async () => {
  rpc = new RpcPool({
    urls: [node],
    sequencerUrl: node,
    chainId: 125,
    lagThresholdBlocks: 20,
    timeoutMs: 8_000,
    healthIntervalMs: 60_000,
  });
  const price = BigInt(await request<Hex>('eth_gasPrice', []));
  fees = {
    maxFeePerGas: String(price * 2n > 10n ** 12n ? price * 2n : 10n ** 12n),
    maxPriorityFeePerGas: '0',
  };
  harness = await openSendHarness(rpc);
  gateway = await harness.app.listen({ host: '127.0.0.1', port: 0 });
}, 120_000);

afterAll(async () => {
  if (harness) {
    const rows = await harness.pool.query<{ evidence: { raw?: Hex } }>(
      "select evidence from wallet_approval_recovery where domain='human'"
    );
    for (const row of rows.rows)
      if (row.evidence.raw) retainedSecrets.add(row.evidence.raw.slice(2));
    await harness.stop();
  }
  rpc?.stop();
  writeFileSync(join(directory, 'retained-secrets.json'), JSON.stringify([...retainedSecrets]), {
    mode: 0o600,
  });
}, 120_000);

async function identical_payment_twice_executes_twice(): Promise<void> {
  const wallet = await harness.wallet(accounts[0]!.privateKey);
  const before = await balance();
  const payment = tx();
  const first = await post(wallet, payment);
  expect(first.status).toBe(200);
  await mined(first.body.tx_hash as Hex);
  const second = await post(wallet, payment);
  expect(second.status).toBe(200);
  expect(second.body.tx_hash).not.toBe(first.body.tx_hash);
  await mined(second.body.tx_hash as Hex);
  expect(await balance()).toBe(before + 34n);
  expect(await rpc.sequencerTransactionCount(wallet.account.address)).toBe(2);
  const signatures = await retained(wallet);
  expect(signatures).toHaveLength(2);
  expect(signatures.map((row) => parseTransaction(row.signed_evidence!).nonce)).toEqual([0, 1]);
}

async function retry_with_the_same_key_returns_the_first_hash(): Promise<void> {
  const wallet = await harness.wallet(accounts[1]!.privateKey);
  const key = randomUUID();
  const payment = tx('23');
  const before = await balance();
  const first = await post(wallet, payment, key);
  expect(first.status).toBe(200);
  const hash = first.body.tx_hash as Hex;
  await mined(hash);
  const signatures = await retained(wallet);
  expect(signatures).toHaveLength(1);
  await restart();
  const changedFee = { ...payment, maxFeePerGas: String(BigInt(fees.maxFeePerGas) * 2n) };
  for (let index = 0; index < 2; index++) {
    const repeat = await post(wallet, changedFee, key);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toMatchObject({
      tx_hash: hash,
      address: wallet.account.address,
      chain_id: 125,
    });
  }
  expect(await retained(wallet)).toEqual(signatures);
  expect(
    (await harness.pool.query('select id from wallet_signatures where wallet_id=$1', [wallet.id]))
      .rowCount
  ).toBe(1);
  expect(await rpc.sequencerTransactionCount(wallet.account.address)).toBe(1);
  expect(await balance()).toBe(before + 23n);

  const otherKey = randomUUID();
  const [concurrent, retry] = await Promise.all([
    post(wallet, payment, otherKey),
    post(wallet, changedFee, otherKey),
  ]);
  expect(concurrent.status).toBe(200);
  expect(retry.status).toBe(200);
  expect(retry.body.tx_hash).toBe(concurrent.body.tx_hash);
  expect(concurrent.body.tx_hash).not.toBe(hash);
  await mined(concurrent.body.tx_hash as Hex);
  expect(await retained(wallet)).toHaveLength(2);
  expect(await balance()).toBe(before + 46n);
}

async function refused_send_releases_its_reservation(): Promise<void> {
  const { sendRequestHash } = await import('../../src/routes/sign.js');
  const wallet = await harness.wallet(accounts[9]!.privateKey);
  const key = randomUUID();
  expect(await request<Hex>('eth_getBalance', [wallet.account.address, 'latest'])).toBe('0x0');
  for (let index = 0; index < 2; index++) {
    const refused = await post(wallet, tx('0', { nonce: 0 }), key);
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ error: 'insufficient_funds' });
    expect(refused.body).not.toHaveProperty('detail');
    expect(await retained(wallet)).toEqual([]);
    expect(
      (
        await harness.pool.query('select nonce from nonce_outstanding where address=$1', [
          wallet.account.address.toLowerCase(),
        ])
      ).rows
    ).toEqual([]);
  }
  const funding = await harness.wallet(accounts[2]!.privateKey);
  const funded = await post(funding, tx(String(10n ** 20n), { to: wallet.account.address }));
  expect(funded.status).toBe(200);
  await mined(funded.body.tx_hash as Hex);
  const accepted = await post(wallet, tx('0', { nonce: 0 }), key);
  expect(accepted.status).toBe(200);
  await mined(accepted.body.tx_hash as Hex);
  expect(await retained(wallet)).toHaveLength(1);

  const expired = await harness.wallet(accounts[3]!.privateKey);
  const expiredKey = randomUUID();
  const transaction = {
    type: 'eip1559' as const,
    chainId: 125,
    nonce: 0,
    to: recipient,
    value: 29n,
    gas: 21_000n,
    maxFeePerGas: BigInt(fees.maxFeePerGas),
    maxPriorityFeePerGas: 0n,
  };
  const input = {
    user_id: expired.subject,
    wallet_id: expired.id,
    address: expired.account.address,
    kind: 'transaction' as const,
    request_hash: sendRequestHash(expiredKey),
    to_address: recipient,
    value_wei: transaction.value,
    chain_id: 125,
  };
  const id = await harness.database.withTransaction((client) =>
    reserveHumanDailyValue(client, input)
  );
  const connection = await harness.pool.connect();
  try {
    await bindHumanSignatureReservation(
      input,
      keccak256(serializeTransaction(transaction)),
      id,
      connection
    );
  } finally {
    connection.release();
  }
  expect(await retained(expired)).toEqual([
    { signature_id: id, signed_evidence: null, tx_hash: null },
  ]);
  await harness.pool.query(
    "update wallet_signatures set created_at=now()-interval '25 hours' where id=$1",
    [id]
  );
  await restart();
  const resumed = await post(
    expired,
    tx('29', { nonce: 0, maxFeePerGas: String(BigInt(fees.maxFeePerGas) * 2n) }),
    expiredKey
  );
  expect(resumed.status).toBe(200);
  await mined(resumed.body.tx_hash as Hex);
  expect(await retained(expired)).toHaveLength(1);
  expect(
    (await harness.pool.query('select id from wallet_signatures where id=$1', [id])).rows
  ).toEqual([]);
}

async function identical_repeat_answers_with_the_earlier_outcome_and_never_with_a_500(): Promise<void> {
  const wallet = await harness.wallet(accounts[4]!.privateKey);
  const reserved = await post(wallet, tx('0'), undefined, 'sign');
  expect(reserved.status).toBe(200);
  const lower = reserved.body.signed_tx as Hex;
  retainedSecrets.add(lower.slice(2));
  expect(parseTransaction(lower).nonce).toBe(0);
  const key = randomUUID();
  const payment = tx('31');
  const first = await post(wallet, payment, key);
  expect(first.status).toBe(202);
  expect(first.body).toMatchObject({ status: 'held', nonce: 1, retry: 'poll_receipt' });
  const hash = first.body.tx_hash as Hex;
  const signatures = await retained(wallet);
  expect(signatures).toHaveLength(2);
  for (let index = 0; index < 2; index++) {
    const repeat = await post(
      wallet,
      { ...payment, maxFeePerGas: String(BigInt(fees.maxFeePerGas) * 2n) },
      key
    );
    expect(repeat.status).toBe(202);
    expect(repeat.body).toMatchObject({
      status: 'held',
      tx_hash: hash,
      nonce: 1,
      retry: 'poll_receipt',
    });
    expect(repeat.body).not.toHaveProperty('detail');
    expect(JSON.stringify(repeat.body)).not.toMatch(/accounting|reservation/i);
  }
  expect(await retained(wallet)).toEqual(signatures);
  await rpc.sendRawTransaction(lower);
  await mined(hash);
  await harness.reconcile();
  const settled = await post(wallet, payment, key);
  expect(settled.status).toBe(200);
  expect(settled.body.tx_hash).toBe(hash);
  expect(await retained(wallet)).toEqual(signatures);

  const refusedWallet = await harness.wallet(accounts[5]!.privateKey);
  for (let index = 0; index < 2; index++) {
    const refused = await post(refusedWallet, tx('37', { nonce: 1 }));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      error: 'nonce_gap',
      expected_nonce: 0,
      supplied_nonce: 1,
    });
    expect(JSON.stringify(refused.body)).not.toMatch(/accounting|reservation|detail/i);
    expect(await retained(refusedWallet)).toEqual([]);
    expect(
      (
        await harness.pool.query('select id from wallet_signatures where wallet_id=$1', [
          refusedWallet.id,
        ])
      ).rows
    ).toEqual([]);
  }
}

test(identical_payment_twice_executes_twice.name, identical_payment_twice_executes_twice);
test(
  retry_with_the_same_key_returns_the_first_hash.name,
  retry_with_the_same_key_returns_the_first_hash
);
test(refused_send_releases_its_reservation.name, refused_send_releases_its_reservation);
test(
  identical_repeat_answers_with_the_earlier_outcome_and_never_with_a_500.name,
  identical_repeat_answers_with_the_earlier_outcome_and_never_with_a_500
);
