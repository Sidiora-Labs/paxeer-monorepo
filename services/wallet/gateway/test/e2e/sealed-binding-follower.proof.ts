import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  createDecipheriv,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
  sign
} from 'node:crypto';
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { dirname, join } from 'node:path';
import { Pool } from 'pg';
import {
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  type Address,
  type Hex
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, test } from 'vitest';
import type { WalletInventoryKey } from '../../src/agent/authority.js';
import { decrypt } from '../../src/crypto.js';
import {
  ADDR_PRECOMPILE,
  addrAbi,
  bindLayerXCalldata,
  bindMessage,
  mainAccountId,
  verifyEd25519
} from '../../src/provision/protocol.js';
import { startLocalWalletGateway } from '../support/local-gateway.js';

type Receipt = {
  transactionHash: Hex;
  blockNumber: Hex;
  blockHash: Hex;
  status: Hex;
  from: Address;
  to: Address;
  logs: Array<{ address: Address; topics: [Hex, ...Hex[]]; data: Hex }>;
};
type ConsensusBlock = {
  block_id: { hash: string };
  block: { header: { height: string; app_hash: string } };
};
type ProvisionRow = {
  state: string;
  ed_public_key: string;
  bind_signature: string | null;
  bind_tx_hash: Hex | null;
  bind_raw_tx: Hex | null;
};
type Wallet = {
  id: string;
  address: Address;
  did: string | null;
  binding_state: string;
};
type Reply = {
  wallet?: Wallet;
  provisioning?: { state: string; awaiting: string | null };
  error?: string;
  detail?: string;
  message?: string;
  identityBinding?: string | null;
};
type Subject = { userId: string; token: string; wallet: Wallet };

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value, `${name} is required`);
  return value;
}

function loopback(endpoint: string): string {
  const url = new URL(endpoint);
  assert.ok(['http:', 'https:', 'postgres:'].includes(url.protocol));
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname),
    `loopback endpoint required (${url.hostname})`
  );
  assert.equal(url.password, '');
  return endpoint;
}

const leader = loopback(required('LOCAL_NODE_SEQUENCER_RPC'));
const follower = loopback(required('LOCAL_NODE_FOLLOWER_RPC'));
const leaderComet = loopback(required('PERPS_DATA_TEST_COMET'));
const followerComet = loopback(required('LOCAL_NODE_FOLLOWER_COMET'));
const recordPath = required('SEALED_BINDING_RECORD');
const logPath = required('SEALED_BINDING_LOG');
const secretsPath = required('SEALED_BINDING_SECRETS');
const secrets = new Set<string>();
const masterKey = randomBytes(32);
const agentSecret = randomBytes(32);
const inventory: WalletInventoryKey[] = [];
let gateway: Awaited<ReturnType<typeof startLocalWalletGateway>> | undefined;
let pool: Pool | undefined;
let owner: Subject;
let binding: ProvisionRow;
let leaderReceipt: Receipt;
let chainId: number;
const facts: Record<string, string | number | boolean> = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8'
  }).trim(),
  leader_rpc: leader,
  follower_rpc: follower,
  leader_comet: leaderComet,
  follower_comet: followerComet,
  members: 5,
  threshold: 3,
  leader_included: false,
  follower_applied: false,
  state_root_equal: false,
  binding_reads_back: false,
  second_binding_refused: false,
  below_threshold_refused: false,
  bad_signature_refused: false,
  second_binding_code: '',
  cases: 7,
  passed: 0,
  cases_todo_or_skipped: 0
};

function remember(bytes: Buffer): void {
  assert.ok(bytes.length >= 16, 'secret material must have sufficient length');
  secrets.add(bytes.toString('hex'));
  secrets.add(bytes.toString('hex').toUpperCase());
  secrets.add(bytes.toString('base64'));
  secrets.add(bytes.toString('base64url'));
}

function saveRecord(): void {
  writeFileSync(
    recordPath,
    Object.entries(facts)
      .map(
        ([name, value]) =>
          `${name} = ${typeof value === 'string' ? JSON.stringify(value) : value}\n`
      )
      .join('')
  );
}

class NodeRefusal extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data: unknown
  ) {
    super(message);
  }
}

async function rpc<T>(endpoint: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8_000)
  });
  assert.equal(response.status, 200, `RPC HTTP status for ${method}`);
  const body = (await response.json()) as {
    result?: T;
    error?: { code: number; message: string; data?: unknown };
  };
  if (body.error) throw new NodeRefusal(body.error.code, body.error.message, body.error.data);
  assert.ok(Object.hasOwn(body, 'result'), `RPC result for ${method}`);
  return body.result as T;
}

async function comet<T>(endpoint: string, path: string): Promise<T> {
  const response = await fetch(`${endpoint}${path}`, {
    signal: AbortSignal.timeout(8_000)
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { result?: T; error?: unknown };
  assert.equal(body.error, undefined);
  // The local consensus RPC serves both wrapped and direct responses.
  return (body.result ?? body) as T;
}

async function waitFor<T>(read: () => Promise<T | null>, description: string): Promise<T> {
  const deadline = Date.now() + 60_000;
  do {
    const result = await read();
    if (result !== null) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(`timed out waiting for ${description}`);
}

function followerAlive(): void {
  const pid = Number(
    readFileSync(join(required('LOCAL_NODE_HOME'), 'bootstrap-peer.pid'), 'utf8').trim()
  );
  assert.ok(Number.isSafeInteger(pid) && pid > 0, 'follower pid');
  process.kill(pid, 0);
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  assert.notEqual(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0], 'Z', 'follower is alive');
  const command = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  assert.ok(
    command.includes(required('LOCAL_NODE_HOME')),
    'follower belongs to the isolated chain'
  );
}

async function receipt(endpoint: string, hash: Hex): Promise<Receipt> {
  return waitFor(
    () => rpc<Receipt | null>(endpoint, 'eth_getTransactionReceipt', [hash]),
    'receipt'
  );
}

async function compareState(height: bigint): Promise<{ blockHash: string; appHash: string }> {
  await waitFor(async () => {
    followerAlive();
    const status = await comet<{ sync_info: { latest_block_height: string } }>(
      followerComet,
      '/status'
    );
    return BigInt(status.sync_info.latest_block_height) >= height + 1n ? true : null;
  }, 'follower to pass the receipt height');
  let appHash = '';
  let blockHash = '';
  for (const h of [height, height + 1n]) {
    const [a, b] = await Promise.all(
      [leaderComet, followerComet].map((endpoint) =>
        comet<ConsensusBlock>(endpoint, `/block?height=${h}`)
      )
    );
    assert.equal(BigInt(a!.block.header.height), h);
    assert.equal(BigInt(b!.block.header.height), h);
    assert.match(a!.block_id.hash, /^[0-9a-fA-F]{64}$/);
    assert.match(a!.block.header.app_hash, /^[0-9a-fA-F]{64}$/);
    assert.equal(b!.block_id.hash, a!.block_id.hash, 'consensus block hash');
    assert.equal(b!.block.header.app_hash, a!.block.header.app_hash, 'application hash');
    if (h === height) blockHash = a!.block_id.hash;
    else appHash = a!.block.header.app_hash;
  }
  followerAlive();
  return { blockHash, appHash };
}

async function compareReceipt(expected: Receipt): Promise<void> {
  const actual = await receipt(follower, expected.transactionHash);
  assert.equal(actual.transactionHash, expected.transactionHash);
  assert.equal(actual.blockNumber, expected.blockNumber);
  assert.equal(actual.blockHash, expected.blockHash);
  assert.equal(actual.status, expected.status);
  assert.deepEqual(actual.logs, expected.logs);
}

async function readBinding(endpoint: string, address: Address) {
  const unified = await rpc<Hex>(endpoint, 'eth_call', [
    {
      to: ADDR_PRECOMPILE,
      data: encodeFunctionData({
        abi: addrAbi,
        functionName: 'getUnifiedAccount',
        args: [address]
      })
    },
    'latest'
  ]);
  const nonce = await rpc<Hex>(endpoint, 'eth_call', [
    {
      to: ADDR_PRECOMPILE,
      data: encodeFunctionData({
        abi: addrAbi,
        functionName: 'layerXBindNonce',
        args: [address]
      })
    },
    'latest'
  ]);
  return {
    account: decodeFunctionResult({
      abi: addrAbi,
      functionName: 'getUnifiedAccount',
      data: unified
    }),
    nonce: decodeFunctionResult({
      abi: addrAbi,
      functionName: 'layerXBindNonce',
      data: nonce
    })
  };
}

async function provision(
  subject: Subject,
  identity = true
): Promise<{ status: number; body: Reply }> {
  assert.ok(gateway);
  const response = await fetch(`${gateway.url}/v1/wallet/provision`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${subject.token}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify(identity ? { stage: 'identity', funding: 'self' } : {}),
    signal: AbortSignal.timeout(180_000)
  });
  return { status: response.status, body: (await response.json()) as Reply };
}

async function row(subject: Subject): Promise<ProvisionRow> {
  assert.ok(pool);
  const result = await pool.query<ProvisionRow>(
    'select state, ed_public_key, bind_signature, bind_tx_hash, bind_raw_tx from account_provisioning where wallet_id=$1',
    [subject.wallet.id]
  );
  assert.equal(result.rows.length, 1);
  return result.rows[0]!;
}

async function sealedWallet(): Promise<Subject> {
  assert.ok(gateway && pool);
  const userId = randomUUID();
  const token = await gateway.identity.mint(userId);
  secrets.add(token);
  const response = await fetch(`${gateway.url}/v1/wallet/provision`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    },
    body: '{}',
    signal: AbortSignal.timeout(15_000)
  });
  const body = (await response.json()) as Reply;
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(body.wallet);
  const stored = await pool.query<{
    encrypted_private_key: string;
    attestor_key_id: string | null;
    migrated_at: string | null;
  }>('select encrypted_private_key, attestor_key_id, migrated_at from wallets where id=$1', [
    body.wallet.id
  ]);
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0]!.attestor_key_id, null);
  assert.equal(stored.rows[0]!.migrated_at, null);
  assert.equal(typeof stored.rows[0]!.encrypted_private_key, 'string');
  const plaintext = decrypt(stored.rows[0]!.encrypted_private_key, masterKey);
  remember(plaintext);
  assert.equal(
    privateKeyToAccount(`0x${plaintext.toString('hex')}`).address,
    getAddress(body.wallet.address)
  );
  plaintext.fill(0);
  return { userId, token, wallet: body.wallet };
}

async function prepareIdentity(subject: Subject): Promise<void> {
  assert.ok(gateway);
  const entry: WalletInventoryKey = {
    key_id: `account:${subject.userId}:standard:ed25519:0`,
    owner: subject.userId,
    epoch: 0,
    curve: 'ed25519',
    public_key: '',
    operations: ['generate']
  };
  inventory.push(entry);
  gateway.network.authority.approveInventory(inventory);
  const response = await provision(subject);
  assert.equal(response.status, 503, JSON.stringify(response.body));
  assert.equal(response.body.error, 'custody_authority_unavailable');
  const prepared = await row(subject);
  assert.equal(prepared.state, 'identity');
  assert.equal(prepared.bind_signature, null);
  assert.equal(prepared.bind_tx_hash, null);
  entry.public_key = await gateway.network.publicKey(entry.key_id);
  assert.equal(prepared.ed_public_key, entry.public_key);
  entry.operations = ['generate', 'sign'];
  gateway.network.authority.approveInventory(inventory);
}

async function send(key: Hex, to: Address, value: bigint, data?: Hex): Promise<Receipt> {
  const account = privateKeyToAccount(key);
  const nonce = Number(
    BigInt(await rpc<Hex>(leader, 'eth_getTransactionCount', [account.address, 'latest']))
  );
  const gasPrice = BigInt(await rpc<Hex>(leader, 'eth_gasPrice', []));
  const raw = await account.signTransaction({
    type: 'legacy',
    chainId,
    nonce,
    to,
    value,
    gasPrice,
    gas: data ? 300_000n : 21_000n,
    ...(data ? { data } : {})
  });
  const hash = await rpc<Hex>(leader, 'eth_sendRawTransaction', [raw]);
  return receipt(leader, hash);
}

async function fund(address: Address): Promise<void> {
  const funded = await send(required('LOCAL_NODE_KEY') as Hex, address, 2_000_000_000_000_000_000n);
  assert.equal(BigInt(funded.status), 1n, 'plain funding transfer succeeds');
  await compareReceipt(funded);
}

function freshIdentity() {
  const pair = generateKeyPairSync('ed25519');
  remember(pair.privateKey.export({ format: 'der', type: 'pkcs8' }));
  const jwk = pair.privateKey.export({ format: 'jwk' });
  assert.ok(jwk.d);
  remember(Buffer.from(jwk.d, 'base64url'));
  const publicKey = pair.publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('hex');
  return { ...pair, publicKey };
}

async function refusal(endpoint: string, from: Address, data: Hex): Promise<string> {
  try {
    await rpc<Hex>(endpoint, 'eth_call', [{ from, to: ADDR_PRECOMPILE, data }, 'latest']);
  } catch (error) {
    assert.ok(error instanceof NodeRefusal, 'the precompile must return an RPC refusal');
    const text = `${error.message} ${JSON.stringify(error.data)}`;
    const codes = text.match(/LXP_[A-Z0-9_]+/g);
    assert.ok(codes?.length, 'precompile refusal must name its code');
    return codes[0]!;
  }
  throw new Error('precompile accepted a refused binding');
}

beforeAll(async function startSealedBindingProof() {
  remember(masterKey);
  remember(agentSecret);
  for (const name of ['LOCAL_NODE_KEY', 'LOCAL_NODE_MAKER_KEY'])
    remember(Buffer.from(required(name).replace(/^0x/, ''), 'hex'));
  chainId = Number(BigInt(await rpc<Hex>(leader, 'eth_chainId', [])));
  assert.equal(chainId, 125);
  assert.equal(BigInt(await rpc<Hex>(follower, 'eth_chainId', [])), BigInt(chainId));
  facts.chain_id = chainId;
  saveRecord();
  gateway = await startLocalWalletGateway(
    leader,
    { tokenCaps: [], selectors: {}, trustedSpenders: [] },
    {
      WALLET_SEALED_KEY_BINDING: 'on',
      WALLET_MASTER_KEY: masterKey.toString('base64'),
      AGENT_JWT_SECRET: agentSecret.toString('hex'),
      ACCOUNT_SETUP_GAS_CAP_WEI: '1000000000000000000',
      LOG_LEVEL: 'error'
    }
  );
  remember(Buffer.from(gateway.adminToken, 'hex'));
  loopback(gateway.url);
  loopback(gateway.identity.url);
  loopback(gateway.database.url);
  for (const node of gateway.network.nodes) loopback(node.apiUrl);
  pool = new Pool({ connectionString: gateway.database.url });
});

afterAll(async function stopSealedBindingProof() {
  await pool?.end();
  await gateway?.stop();
});

async function sealed_wallet_first_binding_is_included_by_the_leader(): Promise<void> {
  owner = await sealedWallet();
  await fund(owner.wallet.address);
  await prepareIdentity(owner);
  const response = await provision(owner);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.provisioning?.state, 'active');
  assert.equal(response.body.wallet?.binding_state, 'bound');
  binding = await row(owner);
  assert.ok(binding.bind_tx_hash);
  assert.ok(binding.bind_signature);
  assert.ok(binding.bind_raw_tx);
  leaderReceipt = await receipt(leader, binding.bind_tx_hash);
  assert.equal(BigInt(leaderReceipt.status), 1n);
  assert.equal(getAddress(leaderReceipt.from), getAddress(owner.wallet.address));
  assert.equal(getAddress(leaderReceipt.to), getAddress(ADDR_PRECOMPILE));
  const events = leaderReceipt.logs
    .filter((log) => log.address.toLowerCase() === ADDR_PRECOMPILE)
    .map((log) =>
      decodeEventLog({
        abi: addrAbi,
        eventName: 'LayerXBound',
        topics: log.topics,
        data: log.data
      })
    );
  assert.equal(events.length, 1);
  assert.equal(getAddress(events[0]!.args.evm), getAddress(owner.wallet.address));
  assert.equal(events[0]!.args.didPublicKey, `0x${binding.ed_public_key}`);
  assert.equal(events[0]!.args.nonce, 0n);
  facts.binding_height = Number(BigInt(leaderReceipt.blockNumber));
  facts.binding_tx_hash = binding.bind_tx_hash;
  facts.leader_included = true;
  saveRecord();
}

async function follower_applies_the_binding_and_reaches_the_same_state_root(): Promise<void> {
  assert.ok(leaderReceipt, 'leader binding receipt exists');
  await compareReceipt(leaderReceipt);
  const agreed = await compareState(BigInt(leaderReceipt.blockNumber));
  facts.block_hash = agreed.blockHash;
  facts.application_hash = agreed.appHash;
  facts.follower_applied = true;
  facts.state_root_equal = true;
  saveRecord();
}

async function binding_reads_back_for_the_account_on_both_nodes(): Promise<void> {
  assert.ok(owner && binding);
  const answers = await Promise.all(
    [leader, follower].map((endpoint) => readBinding(endpoint, owner.wallet.address))
  );
  assert.deepEqual(answers[0], answers[1]);
  for (const answer of answers) {
    assert.equal(getAddress(answer.account[0]), getAddress(owner.wallet.address));
    assert.equal(answer.account[2], `0x${binding.ed_public_key}`);
    assert.equal(answer.account[3], `0x${mainAccountId(`did:layerx:${binding.ed_public_key}`)}`);
    assert.equal(answer.nonce, 1n);
  }
  assert.ok(gateway);
  const response = await fetch(`${gateway.url}/v1/wallet/me`, {
    headers: { authorization: `Bearer ${owner.token}` },
    signal: AbortSignal.timeout(15_000)
  });
  const body = (await response.json()) as Reply;
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.wallet?.binding_state, 'bound');
  assert.equal(body.wallet?.did, `did:layerx:${binding.ed_public_key}`);
  assert.equal(typeof body.identityBinding, 'string');
  secrets.add(body.identityBinding!);
  facts.binding_reads_back = true;
  saveRecord();
}

async function second_binding_for_the_same_account_is_refused(): Promise<void> {
  assert.ok(owner && gateway);
  const before = await Promise.all(
    [leader, follower].map((endpoint) => readBinding(endpoint, owner.wallet.address))
  );
  const counts = await Promise.all(
    [leader, follower].map((endpoint) =>
      rpc<Hex>(endpoint, 'eth_getTransactionCount', [owner.wallet.address, 'latest'])
    )
  );
  assert.equal(counts[0], counts[1]);
  const broadcasts = gateway.rpc.broadcasts.length;
  const response = await provision(owner);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.provisioning?.state, 'active');
  assert.equal(gateway.rpc.broadcasts.length, broadcasts, 'no second binding broadcast');
  for (const [index, endpoint] of [leader, follower].entries()) {
    assert.equal(
      await rpc<Hex>(endpoint, 'eth_getTransactionCount', [owner.wallet.address, 'latest']),
      counts[index]
    );
  }
  const fresh = freshIdentity();
  const message = bindMessage(chainId, owner.wallet.address, before[0]!.nonce);
  const signature = sign(null, message, fresh.privateKey).toString('hex');
  assert.ok(verifyEd25519(fresh.publicKey, message, signature));
  const data = bindLayerXCalldata(fresh.publicKey, signature);
  const codes = await Promise.all(
    [leader, follower].map((endpoint) => refusal(endpoint, owner.wallet.address, data))
  );
  facts.second_binding_leader_code = codes[0]!;
  facts.second_binding_follower_code = codes[1]!;
  facts.second_binding_code = codes[0]!;
  saveRecord();
  assert.deepEqual(codes, ['LXP_ADDR_LAYERX_ADDRESS_BOUND', 'LXP_ADDR_LAYERX_ADDRESS_BOUND']);
  const after = await Promise.all(
    [leader, follower].map((endpoint) => readBinding(endpoint, owner.wallet.address))
  );
  assert.deepEqual(after, before);
  facts.second_binding_refused = true;
  saveRecord();
}

async function binding_below_the_threshold_of_the_set_is_refused(): Promise<void> {
  assert.ok(gateway);
  const subject = await sealedWallet();
  await fund(subject.wallet.address);
  await prepareIdentity(subject);
  const before = await Promise.all(
    [leader, follower].map((endpoint) =>
      rpc<Hex>(endpoint, 'eth_getTransactionCount', [subject.wallet.address, 'latest'])
    )
  );
  assert.deepEqual(before, ['0x0', '0x0']);
  const broadcasts = gateway.rpc.broadcasts.length;
  await Promise.all(
    gateway.network.nodes.slice(0, 3).map((node) => gateway!.network.stopNode(node))
  );
  assert.equal(
    gateway.network.nodes.filter(
      (node) => node.child.exitCode === null && node.child.signalCode === null
    ).length,
    2
  );
  const response = await provision(subject);
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, {
    error: 'wallet_provision_failed',
    detail:
      'quorum: inventory_mismatch: too few distinct approved participant identities are available'
  });
  const stored = await row(subject);
  assert.equal(stored.state, 'identity');
  assert.equal(stored.bind_signature, null);
  assert.equal(stored.bind_tx_hash, null);
  assert.equal(stored.bind_raw_tx, null);
  assert.equal(gateway.rpc.broadcasts.length, broadcasts);
  for (const [index, endpoint] of [leader, follower].entries()) {
    assert.equal(
      await rpc<Hex>(endpoint, 'eth_getTransactionCount', [subject.wallet.address, 'latest']),
      before[index]
    );
    const account = await readBinding(endpoint, subject.wallet.address);
    assert.equal(account.account[2], `0x${'00'.repeat(32)}`);
    assert.equal(account.account[3], `0x${'00'.repeat(32)}`);
    assert.equal(account.nonce, 0n);
  }
  facts.below_threshold_refused = true;
  saveRecord();
}

async function binding_with_a_signature_that_the_identity_key_does_not_verify_is_refused(): Promise<void> {
  const key = generatePrivateKey();
  remember(Buffer.from(key.slice(2), 'hex'));
  const account = privateKeyToAccount(key);
  await fund(account.address);
  const associated = await send(key, account.address, 0n);
  assert.equal(BigInt(associated.status), 1n);
  await compareReceipt(associated);
  const identity = freshIdentity();
  const wrong = freshIdentity();
  const before = await readBinding(leader, account.address);
  assert.deepEqual(await readBinding(follower, account.address), before);
  const message = bindMessage(chainId, account.address, before.nonce);
  const signature = sign(null, message, wrong.privateKey).toString('hex');
  assert.equal(verifyEd25519(identity.publicKey, message, signature), false);
  const data = bindLayerXCalldata(identity.publicKey, signature);
  assert.deepEqual(
    await Promise.all(
      [leader, follower].map((endpoint) => refusal(endpoint, account.address, data))
    ),
    ['LXP_ADDR_LAYERX_SIGNATURE', 'LXP_ADDR_LAYERX_SIGNATURE']
  );
  const rejected = await send(key, ADDR_PRECOMPILE, 0n, data);
  assert.equal(BigInt(rejected.status), 0n);
  assert.deepEqual(rejected.logs, []);
  await compareReceipt(rejected);
  await compareState(BigInt(rejected.blockNumber));
  for (const endpoint of [leader, follower])
    assert.deepEqual(await readBinding(endpoint, account.address), before);
  facts.bad_signature_refused = true;
  saveRecord();
}

function fileSecrets(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) fileSecrets(path);
    else if (
      entry.isFile() &&
      (/(?:\.key|receipt-key\.hex)$/.test(entry.name) ||
        /^(?:priv_validator_key|node_key|test|deployer|validator)\.json$/.test(entry.name))
    ) {
      const text = readFileSync(path, 'utf8').trim();
      secrets.add(text);
      if (text.includes('PRIVATE KEY')) {
        const key = createPrivateKey(text);
        remember(key.export({ format: 'der', type: 'pkcs8' }));
        const jwk = key.export({ format: 'jwk' });
        assert.ok(jwk.d);
        remember(Buffer.from(jwk.d, 'base64url'));
      } else if (/^[a-fA-F0-9]{64}$/.test(text)) remember(Buffer.from(text, 'hex'));
      else if (text.startsWith('{')) {
        const document = JSON.parse(text) as {
          mnemonic?: string;
          priv_key?: { value: string };
        };
        if (document.mnemonic) secrets.add(document.mnemonic);
        if (document.priv_key) remember(Buffer.from(document.priv_key.value, 'base64'));
      }
    }
  }
}

async function residentPrivateKeys(): Promise<void> {
  const pair = freshIdentity();
  Object.defineProperty(globalThis, '__sealedBindingPrivateKeyPrototype', {
    value: Object.getPrototypeOf(pair.privateKey),
    configurable: true
  });
  const inspector = new Session();
  inspector.connect();
  try {
    const prototype = await inspector.post('Runtime.evaluate', {
      expression: 'globalThis.__sealedBindingPrivateKeyPrototype'
    });
    assert.ok(prototype.result.objectId);
    const objects = await inspector.post('Runtime.queryObjects', {
      prototypeObjectId: prototype.result.objectId
    });
    assert.ok(objects.objects.objectId);
    const exported = await inspector.post('Runtime.callFunctionOn', {
      objectId: objects.objects.objectId,
      functionDeclaration:
        'function () { return this.map(key => key.export({ format: "jwk" }).d); }',
      returnByValue: true
    });
    assert.equal(
      exported.exceptionDetails,
      undefined,
      'private keys can be inspected for redaction'
    );
    const privateValues: unknown = exported.result.value;
    assert.ok(
      Array.isArray(privateValues) && privateValues.length >= 4,
      'identity and inventory keys are observed'
    );
    for (const value of privateValues) {
      assert.equal(typeof value, 'string');
      remember(Buffer.from(value, 'base64url'));
    }
  } finally {
    inspector.disconnect();
    Reflect.deleteProperty(globalThis, '__sealedBindingPrivateKeyPrototype');
  }
}

function attestorShares(): void {
  assert.ok(gateway);
  const work = dirname(gateway.network.authority.producerKeyFile);
  for (const node of gateway.network.nodes) {
    const nodeKey = Buffer.from(
      readFileSync(join(work, `${node.nodeId}.key`), 'utf8').trim(),
      'hex'
    );
    const bytes = readFileSync(join(work, node.nodeId, 'shares.db'));
    const records = bytes
      .toString('utf8')
      .match(
        /\{"key_id":"[^"\n]+","curve":"ed25519","public_key":"[^"\n]+","epoch":\d+,"participants":\[[^\]\n]+\],"created_at":\d+,"refreshed_at":\d+,"ciphertext":"[A-Za-z0-9+/=]+"\}/g
      );
    assert.ok(records && records.length >= 2, 'both identity shares are observed');
    for (const raw of new Set(records)) {
      const rec = JSON.parse(raw) as {
        key_id: string;
        curve: string;
        public_key: string;
        epoch: number;
        participants: string[];
        ciphertext: string;
      };
      const fields: Buffer[] = [];
      const field = (value: Buffer) => {
        const size = Buffer.alloc(4);
        size.writeUInt32BE(value.length);
        fields.push(size, value);
      };
      field(Buffer.from('paxeer-attestor-share-v1'));
      field(Buffer.from(rec.key_id));
      field(Buffer.from(rec.curve));
      field(Buffer.from(rec.public_key, 'base64'));
      const epoch = Buffer.alloc(8);
      epoch.writeBigUInt64BE(BigInt(rec.epoch));
      fields.push(epoch);
      const count = Buffer.alloc(4);
      count.writeUInt32BE(rec.participants.length);
      fields.push(count);
      for (const member of rec.participants) field(Buffer.from(member));
      const aad = Buffer.concat(fields);
      const derived = Buffer.from(hkdfSync('sha256', nodeKey, Buffer.alloc(0), aad, 32));
      const ciphertext = Buffer.from(rec.ciphertext, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', derived, ciphertext.subarray(0, 12));
      decipher.setAAD(aad);
      decipher.setAuthTag(ciphertext.subarray(-16));
      const plaintext = Buffer.concat([
        decipher.update(ciphertext.subarray(12, -16)),
        decipher.final()
      ]);
      const stored = JSON.parse(plaintext.toString('utf8')) as {
        bundle: { share: string };
      };
      remember(Buffer.from(stored.bundle.share.padStart(64, '0'), 'hex'));
      plaintext.fill(0);
      derived.fill(0);
    }
    nodeKey.fill(0);
  }
}

async function record_holds_no_secret_of_the_run(): Promise<void> {
  assert.ok(gateway);
  await residentPrivateKeys();
  fileSecrets(gateway.network.pki.dir);
  fileSecrets(dirname(gateway.network.authority.producerKeyFile));
  fileSecrets(required('LOCAL_NODE_HOME'));
  attestorShares();
  appendFileSync(
    logPath,
    gateway.logs.join('') + gateway.network.nodes.map((node) => node.log.join('')).join('')
  );
  const record = readFileSync(recordPath, 'utf8');
  const log = readFileSync(logPath, 'utf8');
  assert.ok(secrets.size > 30, 'run secret inventory is populated');
  for (const secret of secrets) {
    assert.ok(!record.includes(secret), 'record contains no run secret');
    assert.ok(!log.includes(secret), 'log contains no run secret');
  }
  for (const match of `${record}\n${log}`.matchAll(/(?:https?|postgres):\/\/[^\s"'<>\\]+/g))
    loopback(match[0]);
  for (const value of [leader, follower, leaderComet, followerComet])
    assert.ok(record.includes(value));
  writeFileSync(secretsPath, JSON.stringify([...secrets]), { mode: 0o600 });
}

for (const proof of [
  sealed_wallet_first_binding_is_included_by_the_leader,
  follower_applies_the_binding_and_reaches_the_same_state_root,
  binding_reads_back_for_the_account_on_both_nodes,
  second_binding_for_the_same_account_is_refused,
  binding_below_the_threshold_of_the_set_is_refused,
  binding_with_a_signature_that_the_identity_key_does_not_verify_is_refused,
  record_holds_no_secret_of_the_run
])
  test(proof.name, proof);
