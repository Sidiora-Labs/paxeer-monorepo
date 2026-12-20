// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { preProcessFile } from 'typescript';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { preferencesRepository } from '@/platform/storage/repositories';
import { virtualNetwork } from '@/lib/networks';
import { ApprovalHost, useReviewedRequest } from './ApprovalHost';
import { APPROVAL_INERT_MS, type createApprovalHost } from './host';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
let root: Root | null;
let container: HTMLDivElement;
let confirm: ReturnType<typeof createApprovalHost>['confirm'];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = null;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.useRealTimers();
});
async function mount(strict = false) {
  await act(async () => {
    root = createRoot(container);
    const tree = (
      <ApprovalHost>
        {(handler) => {
          confirm = handler;
          return null;
        }}
      </ApprovalHost>
    );
    root.render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  });
}
function transaction(changes: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [
      {
        from: ACCOUNT,
        to: TO,
        value: ethers.toQuantity(ethers.parseEther('1.5')),
        chainId: '0x7d',
        ...changes,
      },
    ],
  };
}
async function ask(request: ConfirmRequest) {
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = confirm(request);
  });
  return { pending };
}
function dialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  expect(dialogs).toHaveLength(1);
  return dialogs[0];
}
function row(label: string): string {
  const term = Array.from(dialog().querySelectorAll('dt')).find(
    (entry) => entry.textContent === label
  );
  expect(term, label).toBeDefined();
  return term!.nextElementSibling!.textContent!;
}
async function press(label: string) {
  const button = Array.from(dialog().querySelectorAll('button')).find(
    (entry) => entry.textContent === label || entry.getAttribute('aria-label') === label
  );
  expect(button, label).toBeDefined();
  if (label === 'Approve') await act(async () => vi.advanceTimersByTime(APPROVAL_INERT_MS));
  await act(async () => button!.click());
}

async function prompt_shows_the_facts_of_a_transaction_and_of_a_message() {
  await mount();
  const first = await ask(transaction());
  expect(dialog().querySelector('h2')?.textContent).toBe('Approve request');
  expect(Array.from(dialog().querySelectorAll('dt'), (entry) => entry.textContent)).toEqual([
    'Request',
    'Account',
    'To',
    'Amount',
    'Network',
    'Network fee',
    'Call data',
  ]);
  expect(row('Request')).toBe('Send');
  expect(row('Account')).toBe(ACCOUNT);
  expect(row('To')).toBe(TO);
  expect(row('Amount')).toBe('1.5 PAX');
  expect(row('Network')).toBe('Paxeer (125)');
  expect(row('Network fee')).toBe('Paid in PAX');
  expect(row('Call data')).toBe('No call data');
  expect(Array.from(dialog().querySelectorAll('button'), (button) => button.textContent)).toEqual([
    '',
    'Reject',
    'Approve',
  ]);
  await press('Reject');
  await expect(first.pending).resolves.toBe(false);

  const token = new ethers.Interface([
    'function transfer(address,uint256)',
    'function approve(address,uint256)',
  ]);
  const call = await ask(
    transaction({ data: token.encodeFunctionData('transfer', [OTHER, 123456789n]) })
  );
  expect(row('Request')).toBe('Contract call');
  expect(row('Call data')).toBe(`0xa9059cbb · 68 bytes · transfer · ${OTHER} · 123456789`);
  await press('Reject');
  await expect(call.pending).resolves.toBe(false);
  const allowance = await ask(
    transaction({ data: token.encodeFunctionData('approve', [OTHER, ethers.MaxUint256]) })
  );
  expect(row('Call data')).toBe(`0x095ea7b3 · 68 bytes · approve · ${OTHER} · Unlimited`);
  await press('Reject');
  await allowance.pending;
  const creation = await ask(
    transaction({ to: undefined, value: '0x1', chainId: '0x7e', data: '0x12345678abcd' })
  );
  expect(row('To')).toBe('Contract creation');
  expect(row('Amount in PAX')).toBe('0.000000000000000001 PAX');
  expect(row('Network')).toBe('Unknown network (126)');
  expect(row('Call data')).toBe('0x12345678 · 6 bytes');
  await press('Reject');
  await creation.pending;
  const saved = {
    ...virtualNetwork(125000001, 'Stored network'),
    rpcUrl: 'https://rpc.example.test/chain/1',
    explorerUrl: 'https://explorer.example.test/chains/1',
  };
  preferencesRepository.write({ ...preferencesRepository.read(), networks: [saved] });
  const virtual = await ask(transaction({ chainId: ethers.toQuantity(saved.chainId) }));
  expect(row('Network')).toBe('Stored network (125000001)');
  await press('Reject');
  await virtual.pending;

  const text = 'Read the complete message\n' + 'A long message. '.repeat(100);
  const message = await ask({
    method: 'personal_sign',
    params: [ethers.hexlify(ethers.toUtf8Bytes(text)), ACCOUNT],
  });
  expect(row('Request')).toBe('Sign message');
  expect(row('Account')).toBe(ACCOUNT);
  expect(row('Message')).toBe(text);
  expect(dialog().querySelector('pre')?.className).toContain('overflow-auto');
  await press('Reject');
  await message.pending;
  for (const bytes of ['0xff', '0x610062', '0x610962']) {
    const binary = await ask({ method: 'personal_sign', params: [bytes, ACCOUNT] });
    expect(row('Message')).toBe(bytes);
    await press('Reject');
    await binary.pending;
  }
  const payload = {
    primaryType: 'Note',
    domain: { name: 'Notes' },
    message: { text: 'The complete typed message', amount: '123' },
  };
  const typed = await ask({
    method: 'eth_signTypedData_v4',
    params: [ACCOUNT, JSON.stringify(payload)],
  });
  expect(row('Request')).toBe('Sign typed data');
  expect(row('Message')).toBe(`Note\nNotes\n${JSON.stringify(payload.message, null, 2)}`);
  await press('Reject');
  await typed.pending;
}
test(
  prompt_shows_the_facts_of_a_transaction_and_of_a_message.name,
  prompt_shows_the_facts_of_a_transaction_and_of_a_message
);

async function prompt_shows_the_network_fee_and_gas_price_of_a_legacy_transaction() {
  await mount();
  const { pending } = await ask(
    transaction({
      gasLimit: ethers.toQuantity(21000n),
      gasPrice: ethers.toQuantity(ethers.parseUnits('100', 'gwei')),
    })
  );
  expect(row('Gas limit')).toBe('21000');
  expect(row('Gas price')).toBe('100.0 gwei');
  expect(row('Network fee')).toBe('0.0021 PAX');
  await press('Reject');
  await expect(pending).resolves.toBe(false);
}
test(
  prompt_shows_the_network_fee_and_gas_price_of_a_legacy_transaction.name,
  prompt_shows_the_network_fee_and_gas_price_of_a_legacy_transaction
);

async function prompt_approves_rejects_and_refuses_on_dismissal() {
  await mount();
  for (const [button, expected] of [
    ['Approve', true],
    ['Reject', false],
    ['Close dialog', false],
  ] as const) {
    const { pending } = await ask(transaction());
    await press(button);
    await expect(pending).resolves.toBe(expected);
    expect(document.querySelector('dialog')).toBeNull();
  }
  const cancelled = await ask(transaction());
  await act(async () => {
    dialog().dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }));
  });
  await expect(cancelled.pending).resolves.toBe(false);
  expect(document.querySelector('dialog')).toBeNull();
  const escaped = await ask(transaction());
  await act(async () => {
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await expect(escaped.pending).resolves.toBe(false);
  expect(document.querySelector('dialog')).toBeNull();
  const outside = await ask(transaction());
  await act(async () => {
    dialog().dispatchEvent(new MouseEvent('click', { clientX: -1, bubbles: true }));
  });
  await expect(outside.pending).resolves.toBe(false);
  expect(document.querySelector('dialog')).toBeNull();
}
test(
  prompt_approves_rejects_and_refuses_on_dismissal.name,
  prompt_approves_rejects_and_refuses_on_dismissal
);

async function prompt_shows_one_request_at_a_time() {
  await mount();
  const first = await ask(transaction());
  const second = await ask(transaction({ to: OTHER, value: '0x1' }));
  expect(row('To')).toBe(TO);
  expect(row('Amount')).toBe('1.5 PAX');
  expect(dialog().textContent).not.toContain(OTHER);
  await press('Approve');
  await expect(first.pending).resolves.toBe(true);
  expect(row('To')).toBe(OTHER);
  expect(row('Amount')).toBe('0.000000000000000001 PAX');
  await press('Reject');
  await expect(second.pending).resolves.toBe(false);
  expect(document.querySelector('dialog')).toBeNull();
}
test(prompt_shows_one_request_at_a_time.name, prompt_shows_one_request_at_a_time);

async function approval_host_draws_nothing_while_no_request_waits() {
  for (const strict of [false, true]) {
    await mount(strict);
    expect(container.childNodes).toHaveLength(0);
    expect(document.querySelector('dialog')).toBeNull();
    const waiting = await ask(transaction());
    expect(dialog().textContent).toContain('Approve request');
    await act(async () => root!.unmount());
    root = null;
    await expect(waiting.pending).resolves.toBe(false);
    await expect(confirm(transaction())).resolves.toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
    expect(container.childNodes).toHaveLength(0);
  }
  const { ApprovalHostMissingError } = await import('./ApprovalHost');
  function Outside() {
    useReviewedRequest();
    return null;
  }
  const rendering = Promise.resolve(
    act(async () => {
      root = createRoot(container);
      root.render(<Outside />);
    })
  );
  await expect(rendering).rejects.toBeInstanceOf(ApprovalHostMissingError);
  await expect(rendering).rejects.toHaveProperty('code', 'approval_host_missing');
  expect(container.childNodes).toHaveLength(0);
}
test(
  approval_host_draws_nothing_while_no_request_waits.name,
  approval_host_draws_nothing_while_no_request_waits
);

function every_page_draws_the_provider_inside_the_approval_host() {
  const src = resolve(__dirname, '../..');
  const providers: string[] = [];
  function visit(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test' && entry.name !== '__tests__') visit(path);
      } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec|case)\.tsx?$/.test(entry.name)) {
        const source = readFileSync(path, 'utf8');
        // Shared case components belong to tests, never to production import paths.
        const caseImports = preProcessFile(source, true, true).importedFiles.filter(
          (entry) => /\.case(?:\.tsx?)?$/.test(entry.fileName)
        );
        expect(caseImports, relative(src, path)).toEqual([]);
        if (/<WalletProvider(?:\s|>)/.test(source))
          providers.push(relative(src, path));
      }
    }
  }
  visit(src);
  expect(providers).toEqual(['wallet/approval/ApprovalHost.tsx']);
  for (const path of [
    'app/page.tsx',
    'surfaces/SurfacePage.tsx',
    'app/account/layout.tsx',
    'app/auth/callback/CallbackClient.tsx',
  ]) {
    expect(readFileSync(join(src, path), 'utf8')).toMatch(/<ApprovedWalletProvider(?:\s|>)/);
  }
}
test(
  every_page_draws_the_provider_inside_the_approval_host.name,
  every_page_draws_the_provider_inside_the_approval_host
);
