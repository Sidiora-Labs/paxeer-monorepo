import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { keccak256, parseTransaction, type Hex } from 'viem';
import { env } from '../src/env.js';
import { PendingReadRefusedError, sharedRpcPool } from '../src/rpc/pool.js';
import { sharedNonceStore } from '../src/nonce/store.js';
import { openSendHarness, type SendHarness } from './support/send-harness.js';
import { newAgentKey } from './support/identity.js';
import { PendingRefusingNode } from './support/pending-refusing-node.js';

const node = new PendingRefusingNode();
let harness: SendHarness;
const recipient = '0x000000000000000000000000000000000000c0de';
const tx = {
  to: recipient,
  value: '0',
  gas: '21000',
  maxFeePerGas: '2000000000',
  maxPriorityFeePerGas: '1000000000',
};

beforeAll(async () => {
  await node.start();
  env.RPC_URLS = [node.url];
  env.SEQUENCER_RPC_URL = node.url;
  env.HYPERPAXEER_RPC_URL = node.url;
  env.AGENT_JWT_SECRET = randomBytes(32).toString('hex');
  harness = await openSendHarness(node.rpc, async (app) => {
    const { installRawBodyParser } = await import('../src/agent/verify.js');
    installRawBodyParser(app);
    await (await import('../src/routes/owner.js')).ownerRoutes(app);
    await (await import('../src/routes/agent.js')).agentRoutes(app);
  });
}, 120_000);

afterAll(async () => {
  sharedRpcPool().stop();
  await harness?.stop();
  await node.stop();
  expect(node.errors).toEqual([]);
}, 120_000);

async function no_route_that_takes_a_nonce_reads_at_the_pending_tag() {
  const user = await harness.wallet();
  node.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  await expect(
    node.rpc.request('eth_getTransactionCount', [user.account.address, 'pending'])
  ).rejects.toMatchObject({
    name: 'PendingReadRefusedError',
    code: -32000,
    message: 'pending served by sequencer',
  });
  await expect(node.rpc.sequencerTransactionCount(user.account.address)).rejects.toBeInstanceOf(
    PendingReadRefusedError
  );
  node.calls.length = 0;
  for (const route of ['/v1/wallet/sign', '/v1/wallet/send']) {
    const response = await harness.app.inject({
      method: 'POST',
      url: route,
      headers: user.headers,
      payload: { tx },
    });
    expect(response.statusCode, route).toBe(200);
    if (route.endsWith('/sign')) await node.rpc.sendRawTransaction(response.json().signed_tx);
  }
  const {
    upsertPrincipalOnVerify,
    claimPrincipal,
    setPrincipalWallet,
    upsertPolicy,
    setPrincipalFrozen,
  } = await import('../src/db/agents.js');
  const { agentWalletUserId } = await import('../src/db/wallets.js');
  const agent = newAgentKey('latest-count');
  await upsertPrincipalOnVerify({
    did: agent.did,
    label: 'latest-count',
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await claimPrincipal(agent.did, user.subject)).toBe(true);
  const delegated = await harness.wallet();
  await harness.pool.query("update wallets set user_id=$2,kind='agent' where id=$1", [
    delegated.id,
    agentWalletUserId(agent.did),
  ]);
  await setPrincipalWallet(agent.did, delegated.id);
  await setPrincipalFrozen(agent.did, false);
  await upsertPolicy(
    agent.did,
    {
      mode: 'full',
      allow_native_transfer: true,
      max_tx_value_wei: 1000000n,
      max_daily_value_wei: 10000000n,
      rate_limit_per_min: 1000,
    },
    user.subject
  );
  node.chain.balances.set(delegated.account.address.toLowerCase(), 10n ** 22n);
  const { agentRequestDigest } = await import('../src/agent/verify.js');
  for (const route of ['/v1/agent/sign', '/v1/agent/send', '/v1/agent/transfer']) {
    const payload = JSON.stringify(
      route.endsWith('transfer')
        ? { to: recipient, amount: '0' }
        : { tx: { ...tx, nonce: route.endsWith('/sign') ? 0 : 1 } }
    );
    const nonce = randomBytes(16);
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 120);
    const response = await harness.app.inject({
      method: 'POST',
      url: route,
      headers: {
        'content-type': 'application/json',
        'x-agent-key': agent.did,
        'x-agent-nonce': nonce.toString('hex'),
        'x-agent-expires': String(expiry),
        'x-agent-signature': agent.sign(
          agentRequestDigest({
            method: `POST ${route}`,
            keyId: agent.did,
            nonce,
            expiry,
            body: Buffer.from(payload),
          })
        ),
      },
      payload,
    });
    expect(response.statusCode, route).toBe(200);
    if (route.endsWith('/sign')) await node.rpc.sendRawTransaction(response.json().signed_tx);
  }
  const nonceRoute = '/v1/agent/nonce';
  const { mintAgentToken } = await import('../src/auth/agentToken.js');
  const agentToken = await mintAgentToken({ did: agent.did, ownerUserId: user.subject });
  const nextNonce = await harness.app.inject({
    method: 'GET',
    url: nonceRoute,
    headers: { authorization: `Bearer ${agentToken.token}` },
  });
  expect(nextNonce.statusCode, nonceRoute).toBe(200);
  expect(nextNonce.json().nonce).toBe(3);
  expect(nextNonce.json().address.toLowerCase()).toBe(delegated.account.address.toLowerCase());
  for (const route of ['fund', 'sweep']) {
    const response = await harness.app.inject({
      method: 'POST',
      url: `/v1/agents/${encodeURIComponent(agent.did)}/${route}`,
      headers: user.headers,
      payload: { amount: '1' },
    });
    expect(response.statusCode, route).toBe(200);
  }
  const setup = await harness.wallet();
  node.chain.balances.set(setup.account.address.toLowerCase(), 10n ** 22n);
  const { sendSetupTransaction } = await import('../src/provision/state.js');
  let retained: Hex | null = null;
  const result = await sendSetupTransaction(
    { nonces: sharedNonceStore(), rpc: sharedRpcPool() },
    setup.account.address,
    (nonce) =>
      setup.account.signTransaction({
        type: 'eip1559',
        chainId: 125,
        nonce,
        to: recipient,
        value: 0n,
        gas: 21000n,
        maxFeePerGas: 2000000000n,
        maxPriorityFeePerGas: 1000000000n,
      }),
    async (raw) => {
      retained = raw;
    }
  );
  expect(result.error).toBeNull();
  expect(retained !== null && keccak256(retained) === result.hash).toBe(true);
  // Sponsored binding reads in provision/bind.ts are outside the nonce-store route cases.
  expect(node.parameterlessMethods.has('eth_maxPriorityFeePerGas')).toBe(true);
  expect(node.calls.filter((call) => (call.params ?? []).includes('pending'))).toEqual([]);
  expect(
    node.calls
      .filter((call) => call.method === 'eth_getTransactionCount')
      .every((call) => call.params?.[1] === 'latest')
  ).toBe(true);
  expect(
    node.calls.filter((call) => call.method === 'eth_getTransactionCount').length
  ).toBeGreaterThanOrEqual(9);
}

async function lowest_free_nonce_is_the_latest_count_plus_the_consecutive_outstanding() {
  const user = await harness.wallet();
  const address = user.account.address.toLowerCase();
  node.latest.set(address, 7);
  await harness.pool.query(
    'insert into nonce_allocations(address,chain_id,next_nonce,latest_seen) values($1,125,99,99)',
    [address]
  );
  const store = sharedNonceStore();
  const signed = async (nonce: number) =>
    user.account.signTransaction({
      type: 'eip1559',
      chainId: 125,
      nonce,
      to: recipient,
      gas: 21000n,
      maxFeePerGas: 2000000000n,
      maxPriorityFeePerGas: 1000000000n,
      value: 0n,
    });
  await store.withSigningSession(address, async (lease) => {
    for (const nonce of [6, 7, 8, 10])
      await lease.track(nonce, keccak256(await signed(nonce)), null);
    expect(await lease.peek()).toBe(9);
    await lease.checkClientNonce(8);
    await expect(lease.checkClientNonce(6)).rejects.toMatchObject({
      name: 'NonceBelowLatestError',
      latest: 7,
    });
    expect(await lease.next()).toBe(9);
    await lease.track(9, keccak256(await signed(9)), null);
    expect(await lease.peek()).toBe(11);
  });
  expect(
    (
      await harness.pool.query(
        'select nonce::text from nonce_outstanding where address=$1 order by nonce_outstanding.nonce',
        [address]
      )
    ).rows.map((row) => Number(row.nonce))
  ).toEqual([7, 8, 9, 10]);
  const response = await harness.app.inject({
    method: 'POST',
    url: '/v1/wallet/sign',
    headers: user.headers,
    payload: { tx },
  });
  expect(response.statusCode).toBe(200);
  expect(parseTransaction(response.json().signed_tx).nonce).toBe(11);
  node.latest.set(address, 12);
  expect(await store.withSigningSession(address, (lease) => lease.peek())).toBe(12);
  expect(
    (await harness.pool.query('select nonce from nonce_outstanding where address=$1', [address]))
      .rows
  ).toEqual([]);
  expect(node.calls.filter((call) => (call.params ?? []).includes('pending'))).toEqual([]);
}

async function pending_refusing_node_forwards_parameterless_single_and_batch_requests() {
  const post = async (body: unknown) => {
    const response = await fetch(node.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const before = node.calls.length;
  expect(await post({ jsonrpc: '2.0', id: 101, method: 'eth_chainId' })).toEqual({
    jsonrpc: '2.0',
    id: 101,
    result: '0x7d',
  });
  expect(
    await post([
      { jsonrpc: '2.0', id: 102, method: 'eth_blockNumber' },
      { jsonrpc: '2.0', id: 103, method: 'eth_chainId' },
      {
        jsonrpc: '2.0',
        id: 104,
        method: 'eth_getTransactionCount',
        params: [recipient, 'pending'],
      },
    ])
  ).toEqual([
    { jsonrpc: '2.0', id: 102, result: expect.stringMatching(/^0x[0-9a-f]+$/) },
    { jsonrpc: '2.0', id: 103, result: '0x7d' },
    { jsonrpc: '2.0', id: 104, error: { code: -32000, message: 'pending served by sequencer' } },
  ]);
  expect(node.calls.slice(before).map((call) => call.params)).toEqual([
    [],
    [],
    [],
    [recipient, 'pending'],
  ]);
}

test(
  no_route_that_takes_a_nonce_reads_at_the_pending_tag.name,
  no_route_that_takes_a_nonce_reads_at_the_pending_tag,
  30_000
);
test(
  lowest_free_nonce_is_the_latest_count_plus_the_consecutive_outstanding.name,
  lowest_free_nonce_is_the_latest_count_plus_the_consecutive_outstanding
);
test(
  pending_refusing_node_forwards_parameterless_single_and_batch_requests.name,
  pending_refusing_node_forwards_parameterless_single_and_batch_requests
);
