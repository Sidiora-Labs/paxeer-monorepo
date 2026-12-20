// @vitest-environment jsdom
import { act, StrictMode, useContext, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { dappApprovalMessages } from '@/lib/locale/dapp-approval-messages';
import { ApprovalHost, useApprovalOpen, useReviewedRequest } from '../approval/ApprovalHost';
import { APPROVAL_INERT_MS, type createApprovalHost } from '../approval/host';
import { ConnectApprovalContext } from './useConnect';
import {
  CONNECT_METHODS,
  type ConnectApprovalPort,
  type ConnectPrompt,
  type DappRequest,
} from './runtime';

const account = {
  id: 'local:one',
  name: 'Daily wallet',
  address: '0x1111111111111111111111111111111111111111',
};
const other = {
  id: 'embedded:two',
  name: 'Second wallet',
  address: '0x2222222222222222222222222222222222222222',
};
const transaction: ConfirmRequest = {
  method: 'eth_sendTransaction',
  params: [{ from: account.address, to: other.address, chainId: '0x7d', value: '0x1' }],
};
let root: Root;
let container: HTMLDivElement;
let port: ConnectApprovalPort;
let open: boolean;
let confirm: ReturnType<typeof createApprovalHost>['confirm'];
let cancelAll: () => void;
let register: ReturnType<typeof createApprovalHost>['register'];
let setLocale: (locale: Locale) => void;

function Probe() {
  const approval = useContext(ConnectApprovalContext)!;
  const shown = useApprovalOpen();
  const reviewed = useReviewedRequest();
  const locale = useLocale();
  useLayoutEffect(() => {
    port = approval;
    open = shown;
    register = reviewed;
    setLocale = locale.setLocale;
  });
  return <div data-relay={shown ? 'paused' : 'active'}>Wallet page</div>;
}
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <LocaleProvider>
          <ApprovalHost>
            {(ask, cancel) => {
              confirm = ask;
              cancelAll = cancel;
              return <Probe />;
            }}
          </ApprovalHost>
        </LocaleProvider>
      </StrictMode>
    );
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function dappRequest(changes: Partial<DappRequest> = {}): DappRequest {
  return {
    id: 'request-one',
    method: transaction.method,
    params: transaction.params as readonly unknown[],
    origin: 'https://example.test',
    origin_status: 'unverified',
    risk: ['unlimited_approval', 'simulation_failed'],
    simulation: { ok: false, gas: '21000', revert_reason: 'Insufficient funds' },
    chain_id: 125,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    ...changes,
  };
}
function proposal(): ConnectPrompt {
  return {
    kind: 'proposal',
    accounts: [account, other],
    proposal: {
      id: 'proposal-one',
      peer: { name: 'Example dApp', url: 'https://example.test' },
      origin: 'https://example.test',
      origin_status: 'attested',
      risk: [],
      chain_id: 125,
      methods: [...CONNECT_METHODS],
      expires_at: new Date(Date.now() + 300_000).toISOString(),
    },
  };
}
async function ask(prompt: ConnectPrompt) {
  const abort = new AbortController();
  let answer!: ReturnType<ConnectApprovalPort['ask']>;
  await act(async () => {
    answer = port.ask(prompt, abort.signal);
  });
  return { answer, abort };
}
async function click(label: string, wait = true) {
  if (wait) await act(async () => vi.advanceTimersByTime(APPROVAL_INERT_MS));
  const button = Array.from(document.querySelectorAll('dialog button')).find(
    (entry) => entry.textContent === label
  ) as HTMLButtonElement;
  expect(button).toBeDefined();
  await act(async () => button.click());
}
function row(label: string) {
  const term = Array.from(document.querySelectorAll('dialog dt')).find(
    (entry) => entry.textContent === label
  );
  expect(term).toBeDefined();
  return term!.nextElementSibling!.textContent;
}

test('proposal overlays the page, names the dApp and lets the user choose accounts on chain 125', async () => {
  expect(open).toBe(false);
  const pending = await ask(proposal());
  expect(open).toBe(true);
  expect(container.querySelector('[data-relay]')?.getAttribute('data-relay')).toBe('paused');
  expect(row('dApp')).toBe('Example dApp');
  expect(row('Origin')).toBe('https://example.test');
  expect(row('Origin status')).toBe('Attested by relay');
  expect(row('Network')).toBe('Paxeer (125)');
  expect(row('Methods')).toContain('Sign message');
  expect(row('Methods')).toContain('Send transaction');
  expect(row('Simulation')).toBe('Not available');
  expect(row('Risk flags')).toBe('No risk flags reported');
  const checkboxes = document.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]');
  expect(checkboxes).toHaveLength(2);
  await act(async () => checkboxes[1].click());
  await click('Approve');
  await expect(pending.answer).resolves.toEqual([account.id]);
  expect(open).toBe(false);
});

test('dApp requests show origin status, every risk, simulation and signing account', async () => {
  const pending = await ask({ kind: 'request', account, request: dappRequest() });
  expect(row('Origin')).toBe('https://example.test');
  expect(row('Origin status')).toBe('Unverified');
  expect(row('Risk flags')).toBe('Unlimited allowance · Simulation failed');
  expect(row('Simulation')).toBe('Failed: Insufficient funds');
  expect(row('Estimated gas')).toBe('21000');
  expect(row('Signing account')).toContain(account.name);
  expect(row('Signing account')).toContain(account.address);
  expect(document.querySelector('[role=note]')?.textContent).toContain('has not been verified');
  expect(row('Request details')).toContain(other.address);
  await click('Reject', false);
  await expect(pending.answer).resolves.toBe(false);
});

test.each(CONNECT_METHODS)('%s has an explicit approval dialog', async (method) => {
  const params =
    method === 'personal_sign'
      ? [ethers.hexlify(ethers.toUtf8Bytes('Sign this message')), account.address]
      : method === 'eth_signTypedData_v4'
        ? [
            account.address,
            JSON.stringify({ domain: { name: 'Example', chainId: 125 }, message: { value: '7' } }),
          ]
        : method === 'wallet_switchEthereumChain'
          ? [{ chainId: '0x7d' }]
          : method === 'eth_sendTransaction'
            ? (transaction.params as readonly unknown[])
            : [];
  const pending = await ask({ kind: 'request', account, request: dappRequest({ method, params }) });
  expect(document.querySelector('dialog')).not.toBeNull();
  expect(open).toBe(true);
  if (method === 'personal_sign') expect(row('Request details')).toBe('Sign this message');
  if (method === 'eth_signTypedData_v4') expect(row('Request details')).toContain('Example');
  await click('Approve', false);
  expect(open).toBe(true);
  await click('Approve');
  await expect(pending.answer).resolves.toBe(true);
  expect(open).toBe(false);
});

test.each(['\u202e', '\u200b', '\0', '\r', '\t', '\u007f', '\u0085'])(
  'personal_sign displays control characters as exact bytes (%j)',
  async (control) => {
    const bytes = ethers.hexlify(ethers.toUtf8Bytes(`Pay${control}100`));
    const pending = await ask({
      kind: 'request',
      account,
      request: dappRequest({ method: 'personal_sign', params: [bytes, account.address] }),
    });
    expect(row('Request details')).toBe(bytes);
    expect(row('Request details')).not.toContain(control);
    await click('Reject', false);
    await expect(pending.answer).resolves.toBe(false);
  }
);

test.each([
  ['0xff00fe', '0xff00fe'],
  [ethers.hexlify(ethers.toUtf8Bytes('First line\nSecond line')), 'First line\nSecond line'],
])(
  'personal_sign preserves non-text bytes and readable multiline text (%s)',
  async (bytes, text) => {
    const pending = await ask({
      kind: 'request',
      account,
      request: dappRequest({ method: 'personal_sign', params: [bytes, account.address] }),
    });
    expect(row('Request details')).toBe(text);
    await click('Reject', false);
    await expect(pending.answer).resolves.toBe(false);
  }
);

test('an app reviewed send has no second prompt but an identical dApp send always asks', async () => {
  register({
    kind: 'transaction',
    account: account.address,
    transaction: { to: other.address as `0x${string}`, value: 1n, chainId: 125 },
  });
  const pending = await ask({ kind: 'request', account, request: dappRequest() });
  expect(open).toBe(true);
  await click('Approve');
  await expect(pending.answer).resolves.toBe(true);
  let signed = false;
  await act(async () => {
    await port.execute(transaction, async () => {
      expect(await confirm(transaction)).toBe(true);
      signed = true;
    });
  });
  expect(signed).toBe(true);
  expect(document.querySelector('dialog')).toBeNull();
  await expect(confirm(transaction)).resolves.toBe(true);
  expect(document.querySelector('dialog')).toBeNull();
  const second = await ask({
    kind: 'request',
    account,
    request: dappRequest({ id: 'request-two' }),
  });
  expect(open).toBe(true);
  await click('Reject');
  await expect(second.answer).resolves.toBe(false);
});

test('lock cancels the visible request and queued proposals and clears approval state', async () => {
  const first = await ask({ kind: 'request', account, request: dappRequest() });
  const second = await ask(proposal());
  expect(document.querySelectorAll('dialog')).toHaveLength(1);
  await act(async () => cancelAll());
  await expect(first.answer).resolves.toBe(false);
  await expect(second.answer).resolves.toBe(false);
  expect(open).toBe(false);
  expect(document.querySelector('dialog')).toBeNull();
});

test('abort removes a queued request without dismissing another approval', async () => {
  const first = await ask(proposal());
  const second = await ask({ kind: 'request', account, request: dappRequest() });
  await act(async () => second.abort.abort());
  await expect(second.answer).resolves.toBe(false);
  expect(open).toBe(true);
  await click('Reject');
  await expect(first.answer).resolves.toBe(false);
  expect(open).toBe(false);
});

test('useApprovalOpen also covers app approvals', async () => {
  let answer!: Promise<boolean>;
  await act(async () => {
    answer = confirm(transaction);
  });
  expect(open).toBe(true);
  await click('Reject');
  await expect(answer).resolves.toBe(false);
  expect(open).toBe(false);
});

test.each(SUPPORTED_LOCALES)(
  'dApp approval wording is complete and rendered in %s',
  async (locale) => {
    await act(async () => setLocale(locale));
    const wording = dappApprovalMessages(locale);
    expect(Object.keys(wording).sort()).toEqual(Object.keys(dappApprovalMessages('en')).sort());
    expect(Object.values(wording).every((value) => value.trim().length > 0)).toBe(true);
    if (locale !== 'en')
      expect(wording.unverifiedWarning).not.toBe(dappApprovalMessages('en').unverifiedWarning);
    const pending = await ask({ kind: 'request', account, request: dappRequest() });
    expect(row(wording.status)).toBe(wording.unverified);
    expect(row(wording.simulation)).toBe(`${wording.failed}: Insufficient funds`);
    expect(document.querySelector('[role=note]')?.textContent).toBe(wording.unverifiedWarning);
    await click(wording.reject);
    await expect(pending.answer).resolves.toBe(false);
  }
);
