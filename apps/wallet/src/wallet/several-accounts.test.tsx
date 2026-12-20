// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { Hex } from '@sidioralabs/paxeer-wallet';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PAXEER_CONFIG } from '@/lib/constants';
import { getWalletQueryScope } from '@/lib/queries/scope';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { secretItemKey } from '@/lib/wallet/v2/accounts';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { createApprovalHost } from './approval/host';
import { IdentitySession } from './identity';
import {
  WalletProvider,
  useWallet,
  useWalletState,
  type WalletContextValue,
  type WalletState,
} from './WalletProvider';
import {
  EMAIL,
  EMAIL_CODE,
  loadConstructions,
  startGateway,
  type TestGateway,
} from './test/gateway';
import type { WalletProviderProps } from './WalletProvider';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const OTHER_PHRASE = `${'abandon '.repeat(11)}about`;
const KEY = `${'0'.repeat(63)}1`;
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let facade: WalletState | null;
let store: ReturnType<typeof createMemoryStore>;
let host: ReturnType<typeof createApprovalHost>;
let gateway: TestGateway | null;
let identity: IdentitySession | null;
let queries: QueryClient;
const originalRpc = PAXEER_CONFIG.rpcUrl;

function wallet(): WalletContextValue {
  if (!current) throw new Error('CONTEXT_MISSING');
  return current;
}
function Probe() {
  const value = useWallet();
  const state = useWalletState();
  useLayoutEffect(() => {
    current = value;
    facade = state;
  });
  return null;
}
async function mount(props: Partial<WalletProviderProps> = {}) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={queries}>
        <WalletProvider
          config={null}
          identity={null}
          eventTarget={new EventTarget()}
          local={{ store }}
          confirm={() => true}
          {...props}
        >
          <Probe />
        </WalletProvider>
      </QueryClientProvider>
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(wallet().status).not.toBe('loading');
    expect(wallet().status).not.toBe('connecting');
  });
}
async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  current = null;
  facade = null;
}
async function restore() {
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  return wallet().activeAccount!;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  store = createMemoryStore();
  host = createApprovalHost();
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  gateway = null;
  identity = null;
  root = null;
  current = null;
  facade = null;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(async () => {
  await unmount();
  host.close();
  queries.clear();
  identity?.stop();
  await gateway?.close();
  container.remove();
  Object.assign(PAXEER_CONFIG, { rpcUrl: originalRpc });
  vi.unstubAllGlobals();
});

async function one_pin_unlocks_every_account() {
  await mount();
  const first = await restore();
  let second!: Awaited<ReturnType<WalletContextValue['addDerivedAccount']>>;
  let third!: typeof second;
  await act(async () => {
    second = await wallet().addDerivedAccount(first.secretId!, 'Savings');
    third = await wallet().addKeyAccount(KEY, 'ignored', 'Imported');
  });
  const shared = await store.get('vault-device-lock');
  await act(async () => wallet().lockLocal());
  await act(async () => {
    await expect(wallet().switchAccount(first.id)).rejects.toMatchObject({
      code: 'SESSION_LOCKED',
    });
  });
  await act(async () => wallet().unlockLocalPin(PIN));
  for (const account of [first, second, third]) {
    await act(async () => wallet().switchAccount(account.id));
    expect(wallet().status).toBe('ready');
    expect(wallet().address).toBe(account.address);
    expect(
      ethers.verifyMessage('Account selection', await wallet().signMessage('Account selection'))
    ).toBe(account.address);
  }
  expect(await store.get('vault-device-lock')).toEqual(shared);
  expect(wallet().accounts.map((account) => account.name)).toEqual([
    'Account 1',
    'Savings',
    'Imported',
  ]);
  expect(facade!.accounts[1]).toMatchObject({
    id: second.id,
    name: 'Savings',
    derivationPath: "m/44'/60'/0'/0/1",
    accountIndex: 1,
  });
}

async function switch_cancels_pending_approvals_and_bumps_the_epoch() {
  await mount({ localConfirm: host.confirm, localOnLock: host.cancelAll });
  const first = await restore();
  let second!: Awaited<ReturnType<WalletContextValue['addDerivedAccount']>>;
  await act(async () => {
    second = await wallet().addDerivedAccount(first.secretId!);
    await wallet().switchAccount(second.id);
  });
  const before = wallet();
  const text = 'Select an account';
  const pending = before.signMessage(text).then(
    () => ({ code: 0 }),
    (error: unknown) => error
  );
  await vi.waitFor(() => expect(host.current()).not.toBeNull());
  const oldKey = [
    'wallet',
    getWalletQueryScope(),
    'balance',
    second.address.toLowerCase(),
  ] as const;
  const newKey = ['wallet', getWalletQueryScope(), 'balance', first.address.toLowerCase()] as const;
  queries.setQueryData(oldKey, 10n);
  queries.setQueryData(newKey, 20n);
  await act(async () => {
    await wallet().switchAccount(first.id);
  });
  expect(await pending).toMatchObject({ code: 4001 });
  expect(host.current()).toBeNull();
  expect(wallet().writeEpoch).toBeGreaterThan(before.writeEpoch);
  expect(wallet().isWriteCurrent(before.writeEpoch, before.address!, before.chainId!)).toBe(false);
  expect(wallet().isWriteCurrent(wallet().writeEpoch, first.address, 125)).toBe(true);
  expect(queries.getQueryState(oldKey)?.isInvalidated).toBe(false);
  expect(queries.getQueryState(newKey)?.isInvalidated).toBe(true);
  await expect(before.wallet!.signMessage(text)).rejects.toThrow();
}

async function switch_emits_accountsChanged() {
  await mount();
  const first = await restore();
  const previous = wallet().wallet!;
  const events: unknown[] = [];
  previous.provider.on?.('accountsChanged', (value) => events.push(value));
  let second!: Awaited<ReturnType<WalletContextValue['addDerivedAccount']>>;
  await act(async () => {
    second = await wallet().addDerivedAccount(first.secretId!);
    await wallet().switchAccount(second.id);
  });
  expect(events).toEqual([[second.address]]);
  expect(await previous.provider.request({ method: 'eth_accounts' })).toEqual([second.address]);
  expect(await wallet().wallet!.accounts()).toEqual([second.address]);
  expect(wallet().accounts).toHaveLength(2);
  expect(wallet().localState.locked).toBe(false);
  await expect(
    previous.provider.request({ method: 'personal_sign', params: ['0x00', second.address] })
  ).rejects.toMatchObject({ code: 4100 });
}

async function cold_start_reopens_the_active_account() {
  await mount();
  const first = await restore();
  let second!: Awaited<ReturnType<WalletContextValue['addDerivedAccount']>>;
  await act(async () => {
    second = await wallet().addDerivedAccount(first.secretId!, 'Savings');
    await wallet().switchAccount(second.id);
    await wallet().renameAccount(first.id, 'Daily');
    await wallet().reorderAccounts([second.id, first.id]);
    await wallet().setAccountHidden(first.id, true);
  });
  await unmount();
  await mount();
  expect(wallet().status).toBe('ready');
  expect(wallet().activeAccount?.id).toBe(second.id);
  expect(wallet().address).toBe(second.address);
  expect(wallet().accounts.map((account) => account.id)).toEqual([second.id, first.id]);
  expect(wallet().accounts[1]).toMatchObject({ name: 'Daily', hidden: true });
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().status).toBe('ready');
  expect(ethers.verifyMessage('Reopened', await wallet().signMessage('Reopened'))).toBe(
    second.address
  );
  expect(custodyChoiceRepository.read()).toBe('local');
}

async function embedded_and_local_listed_together() {
  gateway = await startGateway();
  identity = IdentitySession.create(gateway.config, {
    persistSession: false,
    detectSessionInUrl: false,
  });
  await mount({ config: gateway.config, identity });
  await act(async () => {
    await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
  });
  const embedded = wallet().activeAccount!;
  expect(embedded).toMatchObject({ id: 'embedded', mode: 'embedded', name: EMAIL });
  const first = await restore();
  expect(wallet().accounts.map((account) => account.id)).toEqual(['embedded', first.id]);
  await act(async () => {
    await wallet().switchAccount('embedded');
  });
  expect(wallet().address).toBe(embedded.address);
  expect(wallet().localState.activeId).toBeNull();
  expect(wallet().localState.locked).toBe(false);
  expect(custodyChoiceRepository.read()).toBe('embedded');
  await act(async () => {
    await wallet().switchAccount(first.id);
  });
  expect(wallet().address).toBe(first.address);
  expect(wallet().status).toBe('ready');
  await act(async () => {
    await wallet().switchAccount('embedded');
  });
  expect(
    ethers.verifyMessage(
      loadConstructions().message,
      await wallet().signMessage(loadConstructions().message)
    )
  ).toBe(embedded.address);
  expect(gateway.requests.filter((request) => request.path === '/auth/v1/verify')).toHaveLength(1);
  expect(gateway.requests.filter((request) => request.path === '/auth/v1/logout')).toEqual([]);
}

async function local_send_without_rpc_ends_with_a_message() {
  Object.assign(PAXEER_CONFIG, { rpcUrl: '' });
  await mount();
  await restore();
  const started = Date.now();
  await expect(wallet().send({ to: ethers.ZeroAddress, value: '0.01' })).rejects.toMatchObject({
    message: 'The network is not reachable.',
  });
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(wallet().status).toBe('ready');
}

async function local_send_shows_the_node_reason() {
  const nodeError = {
    code: -32000,
    message: 'insufficient funds for gas * price + value',
  };
  const server = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json');
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-headers', '*');
    response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as
      | { id: number; method: string }
      | Array<{ id: number; method: string }>;
    const reply = ({ id, method }: { id: number; method: string }) => {
      if (method === 'eth_estimateGas' || method === 'eth_sendRawTransaction')
        return { jsonrpc: '2.0', id, error: nodeError };
      const results: Record<string, unknown> = {
        eth_chainId: '0x7d',
        eth_getBalance: '0x0',
        eth_getTransactionCount: '0x0',
        eth_gasPrice: '0x3b9aca00',
        eth_maxPriorityFeePerGas: '0x3b9aca00',
        eth_blockNumber: '0x1',
        eth_getBlockByNumber: {
          hash: ethers.ZeroHash,
          parentHash: ethers.ZeroHash,
          number: '0x1',
          timestamp: '0x1',
          nonce: '0x0000000000000000',
          difficulty: '0x0',
          gasLimit: '0x1c9c380',
          gasUsed: '0x0',
          miner: ethers.ZeroAddress,
          extraData: '0x',
          baseFeePerGas: '0x3b9aca00',
          transactions: [],
        },
      };
      return method in results
        ? { jsonrpc: '2.0', id, result: results[method] }
        : { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    };
    response.end(JSON.stringify(Array.isArray(payload) ? payload.map(reply) : reply(payload)));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const previousRpc = PAXEER_CONFIG.rpcUrl;
  Object.assign(PAXEER_CONFIG, { rpcUrl: url });
  const node = new ethers.JsonRpcProvider(url, 125, { staticNetwork: true, batchMaxCount: 1 });
  try {
    expect(await node.send('eth_chainId', [])).toBe('0x7d');
    await mount();
    await act(async () => {
      await wallet().addPhraseAccount({ generate: true }, PIN);
    });
    const account = wallet().address!;
    expect(await node.getBalance(account)).toBe(0n);
    const tx = { from: account, to: ethers.ZeroAddress, value: '0x1' };
    const error = await node.send('eth_estimateGas', [tx]).then(
      () => null,
      (failure: unknown) => failure
    );
    const expected = (error as { info: { error: { code: number; message: string } } }).info.error;
    expect(expected.message).toMatch(/insufficient|balance|funds/i);
    await expect(
      wallet().sendTransaction({ to: ethers.ZeroAddress as Hex, value: 1n })
    ).rejects.toMatchObject({ code: expected.code, message: expected.message });
    expect(expected.code).not.toBe(-32602);
  } finally {
    node.destroy();
    Object.assign(PAXEER_CONFIG, { rpcUrl: previousRpc });
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

async function provider_removes_one_account_and_keeps_the_other_secret() {
  await mount();
  const first = await restore();
  let second!: Awaited<ReturnType<WalletContextValue['addPhraseAccount']>>;
  await act(async () => {
    second = await wallet().addPhraseAccount({ phrase: OTHER_PHRASE });
  });
  await act(async () => {
    expect(await wallet().removeAccount(second.id, { kind: 'pin', pin: PIN })).toEqual({
      removedSecret: true,
      vaultEmpty: false,
    });
  });
  expect(wallet().activeAccount?.id).toBe(first.id);
  expect(wallet().accounts.map((account) => account.id)).toEqual([first.id]);
  expect(await store.get(secretItemKey(second.secretId!))).toBeUndefined();
  expect(await wallet().showSecret(first.secretId!, { kind: 'pin', pin: PIN })).toEqual({
    kind: 'phrase',
    value: PHRASE,
  });
}

for (const scenario of [
  one_pin_unlocks_every_account,
  switch_cancels_pending_approvals_and_bumps_the_epoch,
  switch_emits_accountsChanged,
  cold_start_reopens_the_active_account,
  embedded_and_local_listed_together,
  local_send_shows_the_node_reason,
  local_send_without_rpc_ends_with_a_message,
  provider_removes_one_account_and_keeps_the_other_secret,
])
  test(scenario.name, scenario, 20000);
