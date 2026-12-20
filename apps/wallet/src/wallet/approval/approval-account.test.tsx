// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, StrictMode, useContext, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { shortenAddress } from '@/lib/format';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { IdentitySession } from '@/wallet/identity';
import { EMAIL, EMAIL_CODE, startGateway, type TestGateway } from '@/wallet/test/gateway';
import { ApprovedWalletProvider, useReviewedRequest } from './ApprovalHost';
import { APPROVAL_INERT_MS, createApprovalHost } from './host';
import { NodeDouble } from './test-support';
import { ConnectApprovalContext } from '@/wallet/connect/useConnect';
import type { ConnectApprovalPort } from '@/wallet/connect/runtime';
import { LocaleProvider } from '@/providers/LocaleProvider';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const FIRST = {
  id: 'first',
  name: 'Daily spending',
  address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
};
const SECOND = {
  id: 'second',
  name: 'Savings',
  address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
};
let root: Root;
let container: HTMLDivElement;
let current: WalletContextValue;
let node: NodeDouble;
let register: ReturnType<typeof useReviewedRequest>;
let gateway: TestGateway | null;
let identity: IdentitySession | null;
let connectApproval: ConnectApprovalPort;

function Probe() {
  const wallet = useWallet();
  const reviewed = useReviewedRequest();
  const approval = useContext(ConnectApprovalContext)!;
  useLayoutEffect(() => {
    current = wallet;
    register = reviewed;
    connectApproval = approval;
  });
  return null;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  node = new NodeDouble();
  gateway = null;
  identity = null;
});

afterEach(async () => {
  await act(async () => root.unmount());
  identity?.stop();
  await gateway?.close();
  node.destroy();
  container.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => {
    root.render(
      <StrictMode>
        <LocaleProvider>
          <ApprovedWalletProvider
            config={null}
            identity={null}
            eventTarget={new EventTarget()}
            local={{ store: createMemoryStore() }}
            localReadProvider={node}
          >
            <Probe />
          </ApprovedWalletProvider>
        </LocaleProvider>
      </StrictMode>
    );
  });
  await act(async () => current.restoreLocalWallet(PHRASE, PIN));
  const first = current.activeAccount!;
  await act(async () => current.renameAccount(first.id, FIRST.name));
  let second!: NonNullable<WalletContextValue['activeAccount']>;
  await act(async () => {
    second = await current.addDerivedAccount(first.secretId!, SECOND.name);
  });
  expect(second.id).not.toBe(first.id);
  expect(second.address).not.toBe(first.address);
  await act(async () => current.switchAccount(first.id));
  return { first, second };
}

function accountRow() {
  const row = document.querySelector('dialog [role="group"][aria-label="Signing account"]');
  expect(row).not.toBeNull();
  return row!.querySelector('[title]')!;
}

async function waitForPrompt() {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.querySelector('dialog')).not.toBeNull();
  });
}

async function press(label: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button')).find(
    (entry) => entry.textContent === label
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

test('approval_row_shows_name_and_short_address', async () => {
  const { first, second } = await mount();
  for (const [account, name] of [
    [first, FIRST.name],
    [second, SECOND.name],
  ] as const) {
    await act(async () => current.switchAccount(account.id));
    let signed!: Promise<string>;
    await act(async () => {
      signed = current.signMessage('Account approval');
    });
    await waitForPrompt();
    expect(accountRow().textContent).toBe(`${name} \u00b7 ${shortenAddress(account.address)}`);
    expect(accountRow().getAttribute('title')).toBe(account.address);
    const accountFact = Array.from(document.querySelectorAll('dialog dt')).find(
      (entry) => entry.textContent === 'Account'
    );
    expect(accountFact?.nextElementSibling?.textContent).toBe(account.address);
    await act(async () => new Promise((resolve) => setTimeout(resolve, APPROVAL_INERT_MS)));
    await press('Approve');
    expect(ethers.verifyMessage('Account approval', await signed)).toBe(account.address);
  }
});

test('request_for_another_account_is_refused_with_its_name', async () => {
  const host = createApprovalHost();
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: FIRST });
  const requests: ConfirmRequest[] = [
    { method: 'personal_sign', params: ['0x1234', SECOND.address.toLowerCase()] },
    { method: 'eth_signTypedData_v4', params: [SECOND.address, '{}'] },
    {
      method: 'eth_sendTransaction',
      params: [{ from: SECOND.address, to: FIRST.address, chainId: '0x7d' }],
    },
  ];
  for (const request of requests) {
    await expect(host.confirm(request)).rejects.toMatchObject({
      code: 4001,
      message: `Request for ${SECOND.name} refused: this account is not active.`,
    });
    expect(host.current()).toBeNull();
  }
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: null });
  await expect(host.confirm(requests[0])).rejects.toMatchObject({ code: 4001 });
  host.close();
});

test('embedded_approval_names_the_account_and_keeps_the_full_address_fact', async () => {
  gateway = await startGateway();
  identity = IdentitySession.create(gateway.config, {
    persistSession: false,
    detectSessionInUrl: false,
  });
  await act(async () => {
    root.render(
      <ApprovedWalletProvider config={gateway!.config} identity={identity}>
        <Probe />
      </ApprovedWalletProvider>
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(current.status).toBe('signed-out');
  });
  await act(async () => current.verifyEmailCode(EMAIL, EMAIL_CODE));
  const account = current.activeAccount!;
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = current.sendTransaction({
      to: FIRST.address as `0x${string}`,
      value: 1n,
      chainId: 125,
      gas: 21000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
      nonce: 0,
    }).catch((error: unknown) => error);
  });
  await waitForPrompt();
  expect(accountRow().textContent).toBe(`${account.name} \u00b7 ${shortenAddress(account.address)}`);
  const accountFact = Array.from(document.querySelectorAll('dialog dt')).find(
    (entry) => entry.textContent === 'Account'
  );
  expect(accountFact?.nextElementSibling?.textContent).toBe(account.address);
  await press('Reject');
  await expect(pending).resolves.toMatchObject({ code: 4001 });
  expect(gateway.requests.filter((entry) => entry.path === '/v1/wallet/send')).toEqual([]);
});

test('switch_rejects_pending_with_4001', async () => {
  const { first, second } = await mount();
  const pending: Promise<unknown>[] = [];
  await act(async () => {
    for (const text of ['First request', 'Second request', 'Third request']) {
      pending.push(
        current.signMessage(text).then(
          () => ({ code: 0 }),
          (error: unknown) => error
        )
      );
    }
    register({ kind: 'message', account: first.address, message: 'Reviewed before switch' });
  });
  await waitForPrompt();
  await act(async () => current.switchAccount(second.id));
  for (const result of await Promise.all(pending)) expect(result).toMatchObject({ code: 4001 });
  expect(document.querySelector('dialog')).toBeNull();
  expect(node.sent).toEqual([]);

  await act(async () => current.switchAccount(first.id));
  let repeated!: Promise<unknown>;
  await act(async () => {
    repeated = current.signMessage('Reviewed before switch').catch((error: unknown) => error);
  });
  await waitForPrompt();
  await press('Reject');
  await expect(repeated).resolves.toMatchObject({ code: 4001 });
});

test('account_rules_precede_reviewed_approvals_and_compare_addresses_without_case', async () => {
  const host = createApprovalHost();
  host.register({ kind: 'message', account: SECOND.address, message: 'Reviewed' });
  host.setAccounts({ accounts: [FIRST, SECOND], activeAccount: FIRST });
  host.register({ kind: 'message', account: SECOND.address, message: 'Reviewed' });
  await expect(
    host.confirm({
      method: 'personal_sign',
      params: [ethers.hexlify(ethers.toUtf8Bytes('Reviewed')), SECOND.address],
    })
  ).rejects.toMatchObject({ code: 4001, message: expect.stringContaining(SECOND.name) });
  const pending = host.confirm({
    method: 'personal_sign',
    params: ['0x1234', FIRST.address.toLowerCase()],
  });
  expect(host.current()?.account).toEqual(FIRST);
  host.answer(host.current()!.id, true);
  await expect(pending).resolves.toBe(true);
  host.close();
});

test('account_identity_changes_cancel_the_queue_even_when_the_address_is_shared', async () => {
  const host = createApprovalHost();
  host.setAccounts({ accounts: [FIRST], activeAccount: FIRST });
  const pending = host.confirm({ method: 'personal_sign', params: ['0x1234', FIRST.address] });
  const id = host.current()!.id;
  host.setAccounts({ accounts: [FIRST], activeAccount: { ...FIRST, name: 'Renamed' } });
  expect(host.current()?.id).toBe(id);
  host.setAccounts({ accounts: [FIRST], activeAccount: { ...FIRST, id: 'other-identity' } });
  host.answer(id, true);
  await expect(pending).resolves.toBe(false);
  expect(host.current()).toBeNull();
  host.close();
});

test('dapp_execution_for_another_account_is_refused_with_its_name', async () => {
  const { first, second } = await mount();
  const sign = vi.fn(async () => 'signed');
  const requests: ConfirmRequest[] = [
    { method: 'personal_sign', params: ['0x1234', second.address.toLowerCase()] },
    { method: 'eth_signTypedData_v4', params: [second.address, '{}'] },
    {
      method: 'eth_sendTransaction',
      params: [{ from: second.address, to: first.address, chainId: '0x7d' }],
    },
  ];
  for (const request of requests) {
    await expect(connectApproval.execute(request, sign)).rejects.toMatchObject({
      code: 4001,
      message: `Request for ${SECOND.name} refused: this account is not active.`,
    });
  }
  expect(sign).not.toHaveBeenCalled();
  expect(document.querySelector('dialog')).toBeNull();
  expect(node.sent).toEqual([]);
});

test('dapp_execution_for_the_active_account_signs_once_without_another_prompt', async () => {
  const { first } = await mount();
  const message = 'Reviewed account';
  const request: ConfirmRequest = {
    method: 'personal_sign',
    params: [ethers.hexlify(ethers.toUtf8Bytes(message)), first.address.toLowerCase()],
  };
  let signature!: string;
  await act(async () => {
    signature = await connectApproval.execute(request, () => current.signMessage(message));
  });
  expect(ethers.verifyMessage(message, signature)).toBe(first.address);
  expect(document.querySelector('dialog')).toBeNull();

  let repeated!: Promise<unknown>;
  await act(async () => {
    repeated = current.signMessage(message).catch((error: unknown) => error);
  });
  await waitForPrompt();
  await press('Reject');
  await expect(repeated).resolves.toMatchObject({ code: 4001 });
});

test('switch_cancels_every_pending_dapp_approval', async () => {
  const { first, second } = await mount();
  const pending: Array<Promise<boolean | readonly string[]>> = [];
  await act(async () => {
    for (const id of ['first', 'second', 'third']) {
      pending.push(
        connectApproval.ask(
          {
            kind: 'request',
            account: first,
            request: {
              id,
              method: 'personal_sign',
              params: ['0x1234', first.address],
              origin: 'https://example.com',
              origin_status: 'verified',
              risk: [],
              chain_id: 125,
              expires_at: new Date(Date.now() + 300_000).toISOString(),
            },
          },
          new AbortController().signal
        )
      );
    }
  });
  await waitForPrompt();
  await act(async () => current.switchAccount(second.id));
  await expect(Promise.all(pending)).resolves.toEqual([false, false, false]);
  expect(document.querySelector('dialog')).toBeNull();
  expect(node.sent).toEqual([]);
});
