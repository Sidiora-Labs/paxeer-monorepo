import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import {
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { WalletProvisionUnavailableError } from '../../../../../sdk/wallet/src/errors.js';
import { embeddedSendSession } from '../../../../../sdk/wallet/test/support/embedded-send.js';
import type { WalletInventoryKey } from '../../src/agent/authority.js';
import { ADDR_PRECOMPILE, addrAbi } from '../../src/provision/protocol.js';
import { startLocalWalletGateway } from '../support/local-gateway.js';
import { startSendBindingStation } from './wallet-send-sdk.station.js';

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value, `${name} is required`);
  return value;
}
const directory = required('WALLET_SEND_SDK_RUN');
const node = required('WALLET_SEND_SDK_RPC');
assert.equal(new URL(node).hostname, '127.0.0.1');
const accounts = JSON.parse(readFileSync(join(directory, 'accounts.json'), 'utf8')) as {
  privateKey: Hex;
  address: Hex;
}[];
const funding = privateKeyToAccount(accounts[0]!.privateKey);
const recipient = accounts[1]!.address;
const token = '0x21f7b20a555199fa73A238B1a91FD0f549068fEe';
const paymaster = '0x4444444444444444444444444444444444444444';
const secrets = new Set(accounts.map((account) => account.privateKey.slice(2)));
let gateway: Awaited<ReturnType<typeof startLocalWalletGateway>>;
let station: Awaited<ReturnType<typeof startSendBindingStation>>;
let pool: Pool;
let owner: { subject: string; address: Hex; session: ReturnType<typeof embeddedSendSession> };
let maxFeePerGas: bigint;

type Receipt = {
  transactionHash: Hex;
  status: Hex;
  from: Hex;
  to: Hex;
  blockNumber: Hex;
  gasUsed: Hex;
  effectiveGasPrice: Hex;
  logs: Array<{ address: Hex; data: Hex; topics: [Hex, ...Hex[]] }>;
};

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(node, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    result: T;
    error?: { code: number; message: string };
  };
  assert.equal(body.error, undefined, `chain RPC ${method}`);
  assert.ok(Object.hasOwn(body, 'result'));
  return body.result;
}

async function receipt(hash: Hex): Promise<Receipt> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const result = await rpc<Receipt | null>('eth_getTransactionReceipt', [hash]);
    if (result) {
      assert.equal(result.transactionHash.toLowerCase(), hash.toLowerCase());
      assert.equal(result.status, '0x1');
      assert.ok(BigInt(result.blockNumber) > 0n);
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('chain receipt deadline exceeded');
}

async function balance(address: Hex): Promise<bigint> {
  return BigInt(await rpc<Hex>('eth_getBalance', [address, 'latest']));
}
async function tokens(address: Hex): Promise<bigint> {
  return decodeFunctionResult({
    abi: erc20Abi,
    functionName: 'balanceOf',
    data: await rpc<Hex>('eth_call', [
      {
        to: token,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [address],
        }),
      },
      'latest',
    ]),
  });
}
async function fund(address: Hex, value: bigint, data?: Hex): Promise<Receipt> {
  const nonce = Number(
    BigInt(await rpc<Hex>('eth_getTransactionCount', [funding.address, 'pending'])),
  );
  const raw = await funding.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce,
    to: address,
    value,
    maxFeePerGas,
    maxPriorityFeePerGas: 0n,
    gas: data ? 300_000n : 21_000n,
    ...(data ? { data } : {}),
  });
  secrets.add(raw.slice(2));
  return receipt(await rpc<Hex>('eth_sendRawTransaction', [raw]));
}
function payment(from: Hex, to: Hex, value: bigint, data?: Hex) {
  return {
    from,
    to,
    value: `0x${value.toString(16)}`,
    gas: data ? '0x493e0' : '0x5208',
    chainId: '0x7d',
    maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
    maxPriorityFeePerGas: '0x0',
    ...(data ? { data } : {}),
  };
}
async function send(
  session: ReturnType<typeof embeddedSendSession>,
  transaction: ReturnType<typeof payment>,
) {
  const hash = (await session.provider.request({
    method: 'eth_sendTransaction',
    params: [transaction],
  })) as Hex;
  assert.match(hash, /^0x[0-9a-fA-F]{64}$/);
  const result = await receipt(hash);
  assert.equal(getAddress(result.from), getAddress(transaction.from));
  assert.equal(getAddress(result.to), getAddress(transaction.to));
  assert.deepEqual(
    await session.provider.request({ method: 'eth_getTransactionReceipt', params: [hash] }),
    result,
  );
  assert.equal(session.sends.at(-1)!.status, 200);
  return result;
}

async function prepareOwner(): Promise<void> {
  const subject = randomUUID();
  const entries: WalletInventoryKey[] = [
    {
      key_id: `wallet:${subject}:standard:secp256k1:0`,
      owner: subject,
      epoch: 0,
      curve: 'secp256k1',
      public_key: '',
      operations: ['generate'],
    },
    {
      key_id: `account:${subject}:standard:ed25519:0`,
      owner: subject,
      epoch: 0,
      curve: 'ed25519',
      public_key: '',
      operations: ['generate'],
    },
  ];
  gateway.network.authority.approveInventory(entries);
  const accessToken = await gateway.identity.mint(subject);
  secrets.add(accessToken);
  const session = embeddedSendSession(gateway.url, node, accessToken);
  assert.deepEqual(
    (await pool.query('select id from wallets where user_id=$1', [subject])).rows,
    [],
  );
  await assert.rejects(
    session.provider.request({ method: 'eth_requestAccounts' }),
    (error: unknown) => {
      assert.ok(error instanceof WalletProvisionUnavailableError);
      assert.equal(error.status, 503);
      assert.equal(error.gatewayCode, 'custody_authority_unavailable');
      return true;
    },
  );
  assert.deepEqual(await session.provider.request({ method: 'eth_accounts' }), []);
  const stored = await pool.query<{ address: Hex }>(
    'select address from wallets where user_id=$1',
    [subject],
  );
  assert.equal(stored.rows.length, 1);
  owner = { subject, address: stored.rows[0]!.address, session };
  for (const entry of entries) {
    entry.public_key = await gateway.network.publicKey(entry.key_id);
    entry.operations = ['generate', 'sign'];
  }
  gateway.network.authority.approveInventory(entries);
  await gateway.restart();
  await fund(owner.address, 10n ** 20n);
  await fund(
    token,
    0n,
    encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [owner.address, 1_000_000_000n],
    }),
  );
  const addresses = await owner.session.provider.request({ method: 'eth_requestAccounts' });
  assert.deepEqual(addresses, [owner.address]);
  assert.deepEqual(owner.session.provisions, [
    { status: 503, error: 'custody_authority_unavailable' },
    { status: 200, error: undefined },
  ]);
  assert.equal(owner.session.provider.bindingStatus().state, 'bound');
  const rows = await pool.query<{
    state: string;
    bind_tx_hash: Hex;
    ed_public_key: string;
    station_request: unknown;
  }>(
    'select state,bind_tx_hash,ed_public_key,station_request from account_provisioning where user_id=$1',
    [subject],
  );
  assert.equal(rows.rows.length, 1);
  const binding = rows.rows[0]!;
  assert.equal(binding.state, 'active');
  assert.ok(binding.station_request);
  const bound = await receipt(binding.bind_tx_hash);
  assert.equal(getAddress(bound.from), getAddress(funding.address));
  assert.equal(getAddress(bound.to), getAddress(owner.address));
  assert.ok(
    bound.logs.some((log) => getAddress(log.address) === getAddress(ADDR_PRECOMPILE)),
  );
  const unified = decodeFunctionResult({
    abi: addrAbi,
    functionName: 'getUnifiedAccount',
    data: await rpc<Hex>('eth_call', [
      {
        to: ADDR_PRECOMPILE,
        data: encodeFunctionData({
          abi: addrAbi,
          functionName: 'getUnifiedAccount',
          args: [owner.address],
        }),
      },
      'latest',
    ]),
  });
  assert.equal(unified[2], `0x${binding.ed_public_key}`);
  assert.equal(
    (await rpc<Hex>('eth_getCode', [owner.address, 'latest'])).toLowerCase(),
    `0xef0100${paymaster.slice(2)}`,
  );
}

beforeAll(async () => {
  assert.equal(await rpc<Hex>('eth_chainId', []), '0x7d');
  assert.ok((await rpc<Hex>('eth_getCode', [paymaster, 'latest'])).length > 100);
  assert.equal(await tokens(funding.address), 10n ** 15n);
  maxFeePerGas = BigInt(await rpc<Hex>('eth_gasPrice', [])) * 2n;
  station = await startSendBindingStation(directory, node, accounts[0]!.privateKey);
  gateway = await startLocalWalletGateway(
    node,
    {
      tokenCaps: [{ address: token, perTransaction: 1_000_000_000n, daily: 10_000_000_000n }],
      selectors: {},
      trustedSpenders: [],
    },
    {
      WALLET_SEALED_KEY_BINDING: 'on',
      WALLET_GAS_STATION_URL: station.url,
      PAXEER_GAS_STATION_PAYMASTER: paymaster,
      PAXEER_GAS_STATION_GAS_LIMIT: '1000000',
      PAXEER_GAS_STATION_MAX_TOKEN_AMOUNT: '1000000',
      WALLET_AUTHORIZATION_DELEGATES: paymaster,
      ACCOUNT_SETUP_GAS_CAP_WEI: '1000000000000000000',
      WALLET_CUSTODY_INVENTORY_REFRESH_INTERVAL_MS: '100',
      LOG_LEVEL: 'error',
    },
  );
  pool = new Pool({ connectionString: gateway.database.url });
}, 180_000);

afterAll(async () => {
  if (gateway) {
    writeFileSync(join(directory, 'gateway.log'), gateway.logs.join(''), { mode: 0o600 });
    const rows = await pool.query<{ signed_evidence: Hex | null }>(
      'select signed_evidence from wallet_signature_reservations',
    );
    for (const row of rows.rows)
      if (row.signed_evidence) secrets.add(row.signed_evidence.slice(2));
  }
  await pool?.end();
  await gateway?.stop();
  await station?.stop();
  writeFileSync(join(directory, 'retained-secrets.json'), JSON.stringify([...secrets]), {
    mode: 0o600,
  });
}, 120_000);

async function sdk_embedded_native_send_executes_on_the_test_chain(): Promise<void> {
  await prepareOwner();
  const before = await balance(recipient);
  const sender = await balance(owner.address);
  const result = await send(owner.session, payment(owner.address, recipient, 17n));
  assert.equal(await balance(recipient), before + 17n);
  assert.equal(
    await balance(owner.address),
    sender - 17n - BigInt(result.gasUsed) * BigInt(result.effectiveGasPrice),
  );
  const custody = await pool.query<{
    encrypted_private_key: string | null;
    attestor_key_id: string;
  }>('select encrypted_private_key,attestor_key_id from wallets where user_id=$1', [
    owner.subject,
  ]);
  assert.equal(custody.rows[0]!.encrypted_private_key, null);
  assert.equal(
    custody.rows[0]!.attestor_key_id,
    `wallet:${owner.subject}:standard:secp256k1:0`,
  );
}

async function sdk_embedded_token_send_executes_on_the_test_chain(): Promise<void> {
  assert.ok(owner);
  const before = await tokens(recipient);
  const sender = await tokens(owner.address);
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [recipient, 123n],
  });
  const result = await send(owner.session, payment(owner.address, token, 0n, data));
  assert.equal(await tokens(recipient), before + 123n);
  assert.equal(await tokens(owner.address), sender - 123n);
  const transfer = result.logs
    .filter((log) => getAddress(log.address) === getAddress(token))
    .map((log) =>
      decodeEventLog({
        abi: erc20Abi,
        eventName: 'Transfer',
        topics: log.topics,
        data: log.data,
      }),
    );
  assert.equal(transfer.length, 1);
  assert.deepEqual(transfer[0]!.args, {
    from: getAddress(owner.address),
    to: getAddress(recipient),
    value: 123n,
  });
  assert.equal(owner.session.sends.length, 2);
  const audits = await pool.query<{
    attestor_audit: { node_id: string; audit_sequence: number }[];
  }>(
    "select attestor_audit from signing_audit where client_subject=$1 and decision='signed' and kind='transaction' and route='/v1/wallet/send'",
    [owner.subject],
  );
  assert.equal(audits.rows.length, 2);
  for (const row of audits.rows) {
    assert.equal(row.attestor_audit.length, 3);
    assert.equal(new Set(row.attestor_audit.map((entry) => entry.node_id)).size, 3);
    assert.ok(row.attestor_audit.every((entry) => entry.audit_sequence > 0));
  }
}

async function provision_without_station_is_a_typed_connect_error(): Promise<void> {
  await gateway.restart({
    WALLET_GAS_STATION_URL: undefined,
    WALLET_SEALED_KEY_BINDING: 'on',
  });
  const subject = randomUUID();
  const accessToken = await gateway.identity.mint(subject);
  secrets.add(accessToken);
  const session = embeddedSendSession(gateway.url, node, accessToken);
  const connections: unknown[] = [];
  session.provider.on('connect', (event) => connections.push(event));
  await assert.rejects(
    session.provider.request({ method: 'eth_requestAccounts' }),
    (error: unknown) => {
      assert.ok(error instanceof WalletProvisionUnavailableError);
      assert.equal(error.status, 503);
      assert.equal(error.gatewayCode, 'gas_station_unconfigured');
      assert.equal(error.code, 4900);
      assert.equal(error.retriable, false);
      return true;
    },
  );
  assert.deepEqual(session.provisions, [{ status: 503, error: 'gas_station_unconfigured' }]);
  assert.deepEqual(await session.provider.request({ method: 'eth_accounts' }), []);
  assert.deepEqual(connections, []);
  assert.equal(session.sends.length, 0);
  assert.deepEqual(
    (await pool.query('select id from wallets where user_id=$1', [subject])).rows,
    [],
  );
}

async function embedded_account_without_a_station_connects_and_pays_its_own_fee(): Promise<void> {
  await gateway.restart({
    WALLET_GAS_STATION_URL: undefined,
    WALLET_SEALED_KEY_BINDING: 'off',
  });
  const subject = randomUUID();
  const accessToken = await gateway.identity.mint(subject);
  secrets.add(accessToken);
  const session = embeddedSendSession(gateway.url, node, accessToken);
  const addresses = (await session.provider.request({
    method: 'eth_requestAccounts',
  })) as Hex[];
  assert.equal(addresses.length, 1);
  const address = addresses[0]!;
  assert.equal(session.provider.bindingStatus().state, 'unbound');
  assert.deepEqual(session.provisions, [{ status: 200, error: undefined }]);
  assert.deepEqual(
    (await pool.query('select id from account_provisioning where user_id=$1', [subject]))
      .rows,
    [],
  );
  assert.equal(await rpc<Hex>('eth_getCode', [address, 'latest']), '0x');
  await fund(address, 10n ** 20n);
  const before = await balance(address);
  const received = await balance(recipient);
  const sponsor = await balance(funding.address);
  const result = await send(session, payment(address, recipient, 29n));
  const fee = BigInt(result.gasUsed) * BigInt(result.effectiveGasPrice);
  assert.ok(fee > 0n);
  assert.equal(await balance(address), before - 29n - fee);
  assert.equal(await balance(recipient), received + 29n);
  assert.equal(await balance(funding.address), sponsor);
  const reconnected = embeddedSendSession(gateway.url, node, accessToken);
  assert.deepEqual(
    await reconnected.provider.request({ method: 'eth_requestAccounts' }),
    addresses,
  );
  assert.equal(reconnected.provider.bindingStatus().state, 'unbound');
  assert.equal(reconnected.sends.length, 0);
}

for (const proof of [
  sdk_embedded_native_send_executes_on_the_test_chain,
  sdk_embedded_token_send_executes_on_the_test_chain,
  provision_without_station_is_a_typed_connect_error,
  embedded_account_without_a_station_connects_and_pays_its_own_fee,
])
  test(proof.name, proof);
