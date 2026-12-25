import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, expect, test } from 'vitest';
import { openSendHarness, type SendHarness } from './support/send-harness.js';
import { keccak256, parseTransaction, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BroadcastOutcomeUnknownError,
  outcomeUnknownBody,
  RpcPool,
  RpcUnavailableError,
  TransactionRejectedError,
} from '../src/rpc/pool.js';
import { TestChain } from './support/chain.js';
import { PendingRefusingNode } from './support/pending-refusing-node.js';
import { env } from '../src/env.js';

const CHAIN_ID = 125;
const RECIPIENT = '0x000000000000000000000000000000000000c0de';
const account = privateKeyToAccount(`0x${'12'.repeat(32)}`);
type Failure =
  'disconnect' | 'http' | 'invalid-json' | 'truncated-body' | 'timeout' | 'body-timeout' | 'none';

async function signedTransaction(nonce: number): Promise<Hex> {
  return account.signTransaction({
    type: 'eip1559',
    chainId: CHAIN_ID,
    nonce,
    to: RECIPIENT,
    value: 17n,
    gas: 21_000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
  });
}

async function withTransport(
  failure: Failure,
  run: (rpc: RpcPool, chain: TestChain, requests: Hex[], sequencerUrl: string) => Promise<void>
): Promise<void> {
  const chain = new TestChain(CHAIN_ID);
  const requests: Hex[] = [];
  const transportErrors: unknown[] = [];
  let proxy: Server | undefined;
  let rpc: RpcPool | undefined;
  try {
    await chain.start();
    proxy = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const raw = Buffer.concat(chunks).toString('utf8');
        const request = JSON.parse(raw) as { method: string; params: Hex[] };
        if (request.method === 'eth_sendRawTransaction') requests.push(request.params[0]!);
        const upstream = await fetch(chain.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: raw,
        });
        const answer = await upstream.text();
        // Lose the answer only after the receiving node has applied the signed transaction.
        if (request.method === 'eth_sendRawTransaction' && chain.sent.length > 0) {
          switch (failure) {
            case 'disconnect':
              req.socket.destroy();
              return;
            case 'http':
              res.writeHead(503);
              res.end('upstream connection lost');
              return;
            case 'invalid-json':
              res.end('<html>upstream connection lost</html>');
              return;
            case 'truncated-body':
              res.writeHead(200, {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(answer),
              });
              res.write(answer.slice(0, 10));
              setImmediate(() => res.destroy());
              return;
            case 'timeout':
              return;
            case 'body-timeout':
              res.writeHead(200, { 'content-type': 'application/json' });
              res.write(answer.slice(0, 10));
              return;
            case 'none':
              break;
          }
        }
        res.writeHead(upstream.status, { 'content-type': 'application/json' });
        res.end(answer);
      } catch (error) {
        transportErrors.push(error);
        res.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      proxy!.once('error', reject);
      proxy!.listen(0, '127.0.0.1', resolve);
    });
    const sequencerUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    rpc = new RpcPool({
      urls: [chain.url],
      sequencerUrl,
      chainId: CHAIN_ID,
      lagThresholdBlocks: 20,
      timeoutMs: 1_000,
      healthIntervalMs: 60_000,
    });
    await run(rpc, chain, requests, sequencerUrl);
    expect(transportErrors).toEqual([]);
  } finally {
    rpc?.stop();
    if (proxy) {
      proxy.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        proxy!.close((error) => (error ? reject(error) : resolve()))
      );
    }
    await chain.stop();
  }
}

async function assertUncertainBroadcast(failure: Failure, nonce: number): Promise<void> {
  await withTransport(failure, async (rpc, chain, requests, sequencerUrl) => {
    chain.balances.set(account.address.toLowerCase(), 10n ** 18n);
    chain.nonces.set(account.address.toLowerCase(), nonce);
    const signed = await signedTransaction(nonce);
    const hash = keccak256(signed);
    const error: unknown = await rpc
      .sendRawTransactionVia(signed)
      .catch((caught: unknown) => caught);
    expect(chain.sent).toHaveLength(1);
    expect(chain.sent[0]).toMatchObject({
      hash,
      nonce,
      from: account.address.toLowerCase(),
      to: RECIPIENT,
      value: 17n,
    });
    expect(chain.balances.get(RECIPIENT)).toBe(17n);
    expect(error).toBeInstanceOf(BroadcastOutcomeUnknownError);
    // broadcastReserved releases a reservation only for this definitive-refusal type.
    expect(error).not.toBeInstanceOf(TransactionRejectedError);
    if (!(error instanceof BroadcastOutcomeUnknownError)) throw error;
    expect(error.hash).toBe(hash);
    expect(error.nonce).toBe(nonce);
    expect(error.member).toBe(1);
    expect(error.members).toBe(2);
    expect(error.message).not.toContain(sequencerUrl);

    // This is the response serializer consumed by the human send route.
    const response = outcomeUnknownBody(error);
    expect(response).toEqual({
      error: 'outcome_unknown',
      tx_hash: hash,
      nonce,
      retry: 'poll_receipt',
      poll: 'eth_getTransactionReceipt',
      outcome_url: `/v1/wallet/send/${hash}`,
      must_not_resubmit: true,
      member: 1,
      members: 2,
    });
    const receipt = await rpc.request(response.poll as string, [response.tx_hash]);
    expect(receipt).toEqual(chain.receipts.get(hash));
    expect(receipt).toMatchObject({ transactionHash: hash, status: '0x1' });
    expect(requests).toEqual([signed]);
    expect(chain.sent).toHaveLength(1);
  });
}

async function sendTransportUncertaintyAfterNodeAcceptance(): Promise<void> {
  await assertUncertainBroadcast('disconnect', 7);
}

async function sendHttpFailureRetainsCanonicalHashAndNonce(): Promise<void> {
  await assertUncertainBroadcast('http', 8);
}

async function sendLostJsonBodyRequiresReceiptPolling(): Promise<void> {
  await assertUncertainBroadcast('invalid-json', 9);
  await assertUncertainBroadcast('truncated-body', 10);
}

async function sendTimeoutPreservesUncertainOutcome(): Promise<void> {
  await assertUncertainBroadcast('timeout', 0);
}

async function sendBodyTimeoutPreservesUncertainOutcome(): Promise<void> {
  await assertUncertainBroadcast('body-timeout', 11);
}

async function definitiveNodeRefusalRemainsRejected(): Promise<void> {
  await withTransport('none', async (rpc, chain, requests) => {
    const signed = await signedTransaction(0);
    const error: unknown = await rpc
      .sendRawTransactionVia(signed)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TransactionRejectedError);
    expect(error).not.toBeInstanceOf(BroadcastOutcomeUnknownError);
    expect(error).toMatchObject({
      code: -32000,
      message: 'insufficient funds for gas * price + value',
    });
    expect(chain.sent).toHaveLength(0);
    expect(requests).toEqual([signed]);
  });
}

async function closedBlockRetryThroughSendRoute(): Promise<void> {
  const harness = await refusalHarness();
  const user = await harness.wallet();
  refusalNode.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  let sends = 0;
  refusalNode.beforeCall = async (call) => {
    if (call.method === 'eth_sendRawTransaction') {
      refusalNode.broadcastRefusal = sends++ === 0 ? 'no block is open; retry' : undefined;
    }
  };
  try {
    const reply = await harness.app.inject({
      method: 'POST',
      url: '/v1/wallet/send',
      headers: user.headers,
      payload: { tx: refusalTx },
    });
    expect(reply.statusCode).toBe(200);
    const sendsForRoute = refusalNode.calls.filter((call) => call.method === 'eth_sendRawTransaction');
    expect(sendsForRoute).toHaveLength(2);
    expect(sendsForRoute[0]!.params).toEqual(sendsForRoute[1]!.params);
    expect(parseTransaction(sendsForRoute[0]!.params[0] as Hex).nonce).toBe(0);
    expect(
      (await harness.pool.query('select count(*)::text as count from nonce_outstanding where address=$1', [
        user.account.address,
      ])).rows[0]!.count
    ).toBe('0');
    expect(
      (await harness.pool.query('select count(*)::text as count, coalesce(sum(value_wei),0)::text as total from wallet_signatures where wallet_id=$1', [
        user.id,
      ])).rows[0]
    ).toEqual({ count: '1', total: '0' });
  } finally {
    refusalNode.beforeCall = undefined;
    refusalNode.broadcastRefusal = undefined;
  }
}

async function threeClosedBlocksKeepTheRejectionAndReleaseNonce(): Promise<void> {
  const harness = await refusalHarness();
  const user = await harness.wallet();
  refusalNode.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  let sends = 0;
  refusalNode.beforeCall = async (call) => {
    if (call.method === 'eth_sendRawTransaction') {
      refusalNode.broadcastRefusal = sends++ < 3 ? 'no block is open; retry' : undefined;
    }
  };
  try {
    const rejected = await harness.app.inject({
      method: 'POST',
      url: '/v1/wallet/send',
      headers: user.headers,
      payload: { tx: refusalTx },
    });
    expect(rejected.statusCode).toBe(422);
    const { sendRefusalBody } = await import('../src/routes/sign.js');
    expect(rejected.json()).toMatchObject({
      ...sendRefusalBody('send_failed'),
      legacy_code: 'send_rejected',
    });
    expect(
      (await harness.pool.query('select count(*)::text as count from nonce_outstanding where address=$1', [
        user.account.address,
      ])).rows[0]!.count
    ).toBe('0');

    refusalNode.broadcastRefusal = undefined;
    const accepted = await harness.app.inject({
      method: 'POST',
      url: '/v1/wallet/send',
      headers: user.headers,
      payload: { tx: refusalTx },
    });
    expect(accepted.statusCode).toBe(200);
    const sendsForRoute = refusalNode.calls.filter((call) => call.method === 'eth_sendRawTransaction');
    expect(parseTransaction(sendsForRoute.at(-1)!.params[0] as Hex).nonce).toBe(0);
  } finally {
    refusalNode.beforeCall = undefined;
    refusalNode.broadcastRefusal = undefined;
  }
}

async function missingSequencerRemainsUnavailableBeforeSend(): Promise<void> {
  await withTransport('none', async (_rpc, chain, requests) => {
    const rpc = new RpcPool({
      urls: [chain.url],
      chainId: CHAIN_ID,
      lagThresholdBlocks: 20,
      timeoutMs: 1_000,
      healthIntervalMs: 60_000,
    });
    await expect(rpc.sendRawTransactionVia(await signedTransaction(0))).rejects.toBeInstanceOf(
      RpcUnavailableError
    );
    expect(requests).toEqual([]);
    expect(chain.sent).toHaveLength(0);
  });
}

test(sendTransportUncertaintyAfterNodeAcceptance.name, sendTransportUncertaintyAfterNodeAcceptance);
test(sendHttpFailureRetainsCanonicalHashAndNonce.name, sendHttpFailureRetainsCanonicalHashAndNonce);
test(sendLostJsonBodyRequiresReceiptPolling.name, sendLostJsonBodyRequiresReceiptPolling);
test(sendTimeoutPreservesUncertainOutcome.name, sendTimeoutPreservesUncertainOutcome);
test(sendBodyTimeoutPreservesUncertainOutcome.name, sendBodyTimeoutPreservesUncertainOutcome);
test(definitiveNodeRefusalRemainsRejected.name, definitiveNodeRefusalRemainsRejected);
test(closedBlockRetryThroughSendRoute.name, closedBlockRetryThroughSendRoute);
test(threeClosedBlocksKeepTheRejectionAndReleaseNonce.name, threeClosedBlocksKeepTheRejectionAndReleaseNonce);
test(
  missingSequencerRemainsUnavailableBeforeSend.name,
  missingSequencerRemainsUnavailableBeforeSend
);

let sendHarness: SendHarness | undefined;
const refusalNode = new PendingRefusingNode();
async function refusalHarness(): Promise<SendHarness> {
  if (!sendHarness) {
    await refusalNode.start();
    sendHarness = await openSendHarness(refusalNode.rpc, async (app) => {
      app.addHook('onRequest', async (req, reply) => {
        if (req.headers['x-plain-refusal'] === 'true')
          return reply.code(503).type('text/plain').send('temporarily unavailable');
      });
    });
  }
  return sendHarness;
}

afterAll(async () => {
  await sendHarness?.stop();
  await refusalNode.stop();
});

const refusalTx = {
  to: RECIPIENT,
  value: '0',
  gas: '21000',
  maxFeePerGas: '2000000000',
  maxPriorityFeePerGas: '1000000000',
};

async function nativeRefusal(nonce?: number, refusal?: string) {
  const harness = await refusalHarness();
  const user = await harness.wallet();
  refusalNode.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  refusalNode.broadcastRefusal = refusal;
  try {
    return await harness.app.inject({
      method: 'POST',
      url: '/v1/wallet/send',
      headers: user.headers,
      payload: { tx: { ...refusalTx, ...(nonce === undefined ? {} : { nonce }) } },
    });
  } finally {
    refusalNode.broadcastRefusal = undefined;
  }
}

async function send_refusals_carry_a_closed_code_and_a_plain_message(): Promise<void> {
  const harness = await refusalHarness();
  const { SEND_REFUSAL_MESSAGES, sendRefusalBody } = await import('../src/routes/sign.js');
  expect(Object.keys(SEND_REFUSAL_MESSAGES).sort()).toEqual(
    [
      'nonce_gap',
      'nonce_used',
      'nonce_gap_pending',
      'insufficient_funds',
      'simulation_failed',
      'send_in_progress',
      'send_failed',
    ].sort()
  );
  for (const [code, message] of Object.entries(SEND_REFUSAL_MESSAGES)) {
    expect(sendRefusalBody(code)).toEqual({ error: code, message });
    expect(message.length).toBeGreaterThan(15);
  }
  const replies = [
    await nativeRefusal(1),
    await nativeRefusal(undefined, 'transaction refused by node'),
    await nativeRefusal(undefined, 'insufficient funds for gas * price + value'),
    await nativeRefusal(undefined, 'same nonce already receipted or held'),
  ];
  expect(replies.map((reply) => reply.statusCode)).toEqual([409, 422, 422, 409]);
  expect(replies.map((reply) => reply.json().error)).toEqual([
    'nonce_gap',
    'send_failed',
    'insufficient_funds',
    'nonce_gap_pending',
  ]);
  for (const reply of replies) {
    const body = reply.json();
    expect(body.message).toBe(
      SEND_REFUSAL_MESSAGES[body.error as keyof typeof SEND_REFUSAL_MESSAGES]
    );
    expect(
      Object.keys(body).every((key) =>
        [
          'error',
          'message',
          'expected_nonce',
          'supplied_nonce',
          'request_id',
          'legacy_code',
        ].includes(key)
      )
    ).toBe(true);
  }
}

async function no_refusal_body_contains_node_or_database_text(): Promise<void> {
  const harness = await refusalHarness();
  const { sendRefusalBody } = await import('../src/routes/sign.js');
  const nodeText = 'same nonce already receipted or held';
  const databaseText = 'private reservation accounting detail';
  for (const code of [
    'nonce_gap',
    'nonce_used',
    'nonce_gap_pending',
    'insufficient_funds',
    'simulation_failed',
    'send_in_progress',
    'send_failed',
    'unclassified',
  ]) {
    const body = sendRefusalBody(code, {
      message: nodeText,
      detail: databaseText,
      data: { nodeText },
    });
    expect(JSON.stringify(body)).not.toContain(nodeText);
    expect(JSON.stringify(body)).not.toContain(databaseText);
    expect(body).not.toHaveProperty('detail');
    expect(body).not.toHaveProperty('data');
  }
  const user = await harness.wallet();
  await harness.pool
    .query(`create function refuse_nonce_insert() returns trigger language plpgsql as $$
    begin raise exception 'private reservation accounting detail'; end $$;
    create trigger refuse_nonce_insert before insert on nonce_allocations
    for each row execute function refuse_nonce_insert()`);
  try {
    const reply = await harness.app.inject({
      method: 'POST',
      url: '/v1/wallet/send',
      headers: user.headers,
      payload: { tx: { to: RECIPIENT, value: '0' } },
    });
    expect(reply.statusCode).toBe(500);
    expect(reply.json()).toMatchObject(sendRefusalBody('send_failed'));
    expect(reply.body).not.toContain(databaseText);
    expect(reply.body).not.toContain('nonce_allocations');
    expect(harness.logs.some((line) => line.includes(databaseText))).toBe(true);
    expect(
      (await harness.pool.query('select id from wallet_signatures where wallet_id=$1', [user.id]))
        .rows
    ).toEqual([]);
  } finally {
    await harness.pool.query(
      'drop trigger refuse_nonce_insert on nonce_allocations; drop function refuse_nonce_insert()'
    );
  }
}

test(
  send_refusals_carry_a_closed_code_and_a_plain_message.name,
  send_refusals_carry_a_closed_code_and_a_plain_message
);
test(
  no_refusal_body_contains_node_or_database_text.name,
  no_refusal_body_contains_node_or_database_text
);

async function answers_of_earlier_layers_pass_the_send_route_unchanged() {
  const harness = await refusalHarness();
  const user = await harness.wallet();
  const call = (url: string, payload: unknown = { tx: refusalTx }, headers = user.headers) =>
    harness.app.inject({ method: 'POST', url, headers, payload });
  const withoutRequestId = (body: Record<string, unknown>) => {
    const { request_id, ...rest } = body;
    return rest;
  };
  const sameReply = async (payload: unknown, status: number) => {
    const sign = await call('/v1/wallet/sign', payload);
    const send = await call('/v1/wallet/send', payload);
    expect(sign.statusCode).toBe(status);
    expect(send.statusCode).toBe(status);
    expect(withoutRequestId(send.json())).toEqual(withoutRequestId(sign.json()));
    return send;
  };
  const invalid = await sameReply({}, 400);
  expect(invalid.json()).toMatchObject({ error: 'invalid_body', issues: expect.any(Array) });
  expect(invalid.json().issues.length).toBeGreaterThan(0);
  const signIn = await call('/v1/wallet/sign', {}, {});
  const sendIn = await call('/v1/wallet/send', {}, {});
  expect(sendIn.statusCode).toBe(401);
  expect(sendIn.body).toBe(signIn.body);
  expect(sendIn.json()).toEqual({ error: 'missing or malformed Authorization header' });
  const originalCap = env.POLICY_MAX_TX_VALUE_WEI;
  try {
    env.POLICY_MAX_TX_VALUE_WEI = 0n;
    const denied = await sameReply({ tx: { ...refusalTx, value: '1' } }, 403);
    expect(denied.json()).toMatchObject({ error: 'TX_VALUE_CAP' });
  } finally {
    env.POLICY_MAX_TX_VALUE_WEI = originalCap;
  }
  await harness.pool.query(
    'alter table wallet_signatures rename column value_wei to retained_value'
  );
  try {
    const unavailable = await sameReply({ tx: { ...refusalTx, value: '1' } }, 503);
    expect(unavailable.json()).toMatchObject({
      error: 'POLICY_UNAVAILABLE',
      message: 'daily signing authority could not be established',
    });
  } finally {
    await harness.pool.query(
      'alter table wallet_signatures rename column retained_value to value_wei'
    );
  }
  await harness.pool.query(
    "insert into rate_limit_windows(scope,subject,window_start,hits) values('client',$1,date_trunc('minute',now()),1000) on conflict(scope,subject,window_start) do update set hits=1000",
    [user.subject]
  );
  const limited = await sameReply({ tx: refusalTx }, 429);
  expect(limited.json()).toMatchObject({
    error: 'rate_limited',
    scope: 'client',
    limit_per_minute: 1000,
    retry_after_seconds: expect.any(Number),
  });
  expect(Number(limited.headers['retry-after'])).toBe(limited.json().retry_after_seconds);
  await harness.pool.query('delete from rate_limit_windows where subject=$1', [user.subject]);
  await harness.pool.query(
    'update wallets set migrated_at=now(),encrypted_private_key=null,attestor_key_id=$2 where id=$1',
    [user.id, `wallet:${user.subject}:standard:secp256k1:0`]
  );
  const backend = await sameReply({ tx: refusalTx }, 503);
  expect(backend.json()).toMatchObject({
    error: 'attestor_quorum_refused',
    category: 'quorum',
    code: 'attestor_unconfigured',
    message: 'quorum: attestor_unconfigured: wallet attestor custody is unavailable',
  });
  const plain = await call('/v1/wallet/send', {}, { ...user.headers, 'x-plain-refusal': 'true' });
  expect(plain.statusCode).toBe(503);
  expect(plain.headers['content-type']).toContain('text/plain');
  expect(plain.body).toBe('temporarily unavailable');
}

async function renamed_refusals_carry_the_earlier_name_as_legacy_code() {
  const harness = await refusalHarness();
  const used = await harness.wallet();
  refusalNode.latest.set(used.account.address.toLowerCase(), 1);
  const answer = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: used.headers,
    payload: { tx: { ...refusalTx, nonce: 0 } },
  });
  expect(answer.statusCode).toBe(409);
  expect(answer.json()).toMatchObject({ error: 'nonce_used', legacy_code: 'nonce_below_latest' });
  const outstanding = await harness.wallet();
  const raw = await outstanding.account.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce: 0,
    to: RECIPIENT,
    value: 0n,
    gas: 21000n,
    maxFeePerGas: 2000000000n,
    maxPriorityFeePerGas: 1000000000n,
  });
  await harness.nonces.withSigningSession(outstanding.account.address, (lease) =>
    lease.track(0, keccak256(raw), null)
  );
  const busy = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: outstanding.headers,
    payload: { tx: { ...refusalTx, nonce: 0 } },
  });
  expect(busy.statusCode).toBe(409);
  expect(busy.json()).toMatchObject({
    error: 'send_in_progress',
    legacy_code: 'nonce_outstanding',
  });
  await harness.pool.query(
    "update nonce_outstanding set created_at=now()-interval '10 minutes' where address=$1",
    [outstanding.account.address.toLowerCase()]
  );
  refusalNode.chain.fail('eth_getTransactionByHash');
  const unresolved = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: outstanding.headers,
    payload: { tx: { ...refusalTx, nonce: 1 } },
  });
  expect(unresolved.statusCode).toBe(409);
  expect(unresolved.json()).toMatchObject({
    error: 'nonce_gap_pending',
    legacy_code: 'nonce_unresolved',
  });
  const conflict = await nativeRefusal(undefined, 'same nonce already receipted or held');
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json()).toMatchObject({
    error: 'nonce_gap_pending',
    legacy_code: 'nonce_conflict',
  });
  for (const [nodeMessage, code] of [
    ['transaction refused', 'send_failed'],
    ['insufficient funds for gas * price + value', 'insufficient_funds'],
  ]) {
    const rejected = await nativeRefusal(undefined, nodeMessage);
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toMatchObject({ error: code, legacy_code: 'send_rejected' });
    expect(rejected.body).not.toContain(nodeMessage);
  }
}

test(
  answers_of_earlier_layers_pass_the_send_route_unchanged.name,
  answers_of_earlier_layers_pass_the_send_route_unchanged
);
test(
  renamed_refusals_carry_the_earlier_name_as_legacy_code.name,
  renamed_refusals_carry_the_earlier_name_as_legacy_code
);
