// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { SendConfirmation } from '@/widgets/send/SendConfirmation';
import { useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { ApprovedWalletProvider, useReviewedRequest } from './ApprovalHost';
import { APPROVAL_INERT_MS } from './host';
import {
  NodeDouble,
  CredentialsDouble,
  BrowserChannel,
  BrowserWindow,
  BrowserDocument,
} from './test-support';

vi.hoisted(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
});

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x2222222222222222222222222222222222222222';
const tokenCalls = new ethers.Interface(['function transfer(address,uint256)']);
const realSetTimeout = globalThis.setTimeout;
let root: Root;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let node: NodeDouble;
let environment: LocalWalletEnvironment;
let register: ReturnType<typeof useReviewedRequest>;
let approvalPrompts: number;
let observer: MutationObserver;
function Probe() {
  const value = useWallet();
  register = useReviewedRequest();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}
function wallet() {
  if (!current) throw new Error('CONTEXT_MISSING');
  return current;
}
beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  current = null;
  node = new NodeDouble();
  BrowserChannel.opened = [];
  environment = {
    store: createMemoryStore(),
    browser: {
      credentials: new CredentialsDouble(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
        getClientCapabilities: async () => ({ 'extension:prf': true }),
      },
    },
    enrollment: {
      rpName: 'Paxeer Wallet',
      hostname: 'wallet.example',
      displayLabel: 'Device wallet',
    },
    now: () => Date.now(),
    window: new BrowserWindow(),
    document: new BrowserDocument(),
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  approvalPrompts = 0;
  const seen = new WeakSet<Element>();
  observer = new MutationObserver(() => {
    for (const dialog of document.querySelectorAll('dialog')) {
      if (dialog.querySelector('h2')?.textContent === 'Approve request' && !seen.has(dialog)) {
        seen.add(dialog);
        approvalPrompts += 1;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
});
afterEach(async () => {
  await act(async () => root.unmount());
  observer.disconnect();
  node.destroy();
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => realSetTimeout(resolve, 10));
    });
  }
  throw new Error(`Condition not reached: ${current?.status}, ${current?.error}`);
}
async function renderLocal(children: ReactNode = null) {
  await act(async () => {
    root.render(
      <LocaleProvider>
        <ApprovedWalletProvider
          config={null}
          identity={null}
          eventTarget={environment.window}
          local={environment}
          localReadProvider={node}
        >
          <Probe />
          {children}
        </ApprovedWalletProvider>
      </LocaleProvider>
    );
  });
}
async function restore() {
  await renderLocal();
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  expect(wallet().status).toBe('ready');
  expect(wallet().mode).toBe('local');
  expect(wallet().address).toBe(ADDRESS);
}
function approval(): HTMLDialogElement | undefined {
  return Array.from(document.querySelectorAll('dialog')).find(
    (entry) => entry.querySelector('h2')?.textContent === 'Approve request'
  );
}
function row(label: string): string {
  const term = Array.from(approval()!.querySelectorAll('dt')).find(
    (entry) => entry.textContent === label
  );
  expect(term, label).toBeDefined();
  return term!.nextElementSibling!.textContent!;
}
async function press(label: string, within: ParentNode = document) {
  const button = Array.from(within.querySelectorAll('button')).find(
    (entry) => entry.textContent === label || entry.getAttribute('aria-label') === label
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function approve() {
  await act(async () => vi.advanceTimersByTime(APPROVAL_INERT_MS));
  await press('Approve', approval());
}

async function lock_rejects_every_waiting_request_and_ends_every_registration() {
  await restore();
  for (const path of ['manual', 'idle', 'failed-pin', 'sign-out', 'removal'] as const) {
    if (path === 'idle') {
      await act(async () => wallet().setLocalIdleMinutes(5));
      await act(async () => vi.advanceTimersByTime(299_999));
    }
    const release = register({
      kind: 'transaction',
      account: ADDRESS,
      transaction: { to: TO, value: ethers.parseEther('0.01'), chainId: 125 },
    });
    const rejected = [
      expect(wallet().signMessage(`First request ${path}`)).rejects.toMatchObject({ code: 4001 }),
      expect(wallet().signMessage(`Second request ${path}`)).rejects.toMatchObject({ code: 4001 }),
    ];
    await until(() => approval() !== undefined);
    expect(approval()!.textContent).toContain(`First request ${path}`);
    if (path === 'manual') await act(async () => wallet().lockLocal());
    if (path === 'idle') {
      await act(async () => vi.advanceTimersByTime(1));
    }
    if (path === 'failed-pin') {
      await act(async () => wallet().lockLocal());
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await act(async () => {
          await expect(wallet().unlockLocalPin('827593')).rejects.toMatchObject({
            code: 'PIN_REFUSED',
          });
        });
      }
    }
    if (path === 'sign-out')
      await act(async () => {
        await wallet().signOut();
      });
    if (path === 'removal')
      await act(async () => {
        await wallet().removeLocalWallet({ kind: 'pin', pin: PIN });
      });
    await Promise.all(rejected);
    expect(approval(), path).toBeUndefined();
    expect(wallet().localState.locked).toBe(true);
    expect(node.sent).toHaveLength(0);
    if (path === 'removal') {
      expect(wallet().hasLocalWallet).toBe(false);
      await act(async () => {
        await wallet().restoreLocalWallet(PHRASE, PIN);
      });
    } else {
      await act(async () => {
        await wallet().unlockLocalPin(PIN);
      });
    }
    expect(wallet().status).toBe('ready');
    const asked = expect(wallet().send({ to: TO, value: '0.01' })).rejects.toMatchObject({
      code: 4001,
    });
    await until(() => approval() !== undefined);
    expect(row('To')).toBe(TO);
    expect(row('Amount')).toBe('0.01 PAX');
    expect(node.sent).toHaveLength(0);
    await press('Reject', approval());
    await asked;
    release();
  }
}
test(
  lock_rejects_every_waiting_request_and_ends_every_registration.name,
  lock_rejects_every_waiting_request_and_ends_every_registration
);

async function token_send_through_the_send_review_is_signed_once_without_a_prompt() {
  await restore();
  let sent: Promise<string> | undefined;
  let completed = false;
  function review(amount: string) {
    return (
      <SendConfirmation
        to={TO}
        amount="1.234567"
        chainId={125}
        token={{ symbol: 'TEST', address: TOKEN, decimals: 6 }}
        onConfirm={async () => {
          sent = wallet().send({ to: TO, value: amount, tokenAddress: TOKEN, decimals: 6 });
          await sent;
          completed = true;
        }}
      />
    );
  }
  await renderLocal(review('1.234567'));
  await press('Send');
  await press('Confirm send');
  await until(() => completed);
  expect(await sent).toBe(ethers.keccak256(node.sent[0]));
  expect(approvalPrompts).toBe(0);
  expect(approval()).toBeUndefined();
  expect(node.sent).toHaveLength(1);
  const signed = ethers.Transaction.from(node.sent[0]);
  expect(signed.from).toBe(ADDRESS);
  expect(signed.to).toBe(TOKEN);
  expect(signed.chainId).toBe(125n);
  expect(signed.value).toBe(0n);
  expect(signed.data).toBe(tokenCalls.encodeFunctionData('transfer', [TO, 1234567n]));
  completed = false;
  await renderLocal(review('2.345678'));
  await press('Send');
  await press('Confirm send');
  await until(() => approval() !== undefined);
  expect(row('Recipient')).toBe(TO);
  expect(row('Token contract')).toBe(TOKEN);
  expect(row('Token amount')).toBe('2345678 raw units');
  expect(node.sent).toHaveLength(1);
  expect(node.feeCalls).toBe(1);
  expect(completed).toBe(false);
  await approve();
  await until(() => completed);
  expect(await sent).toBe(ethers.keccak256(node.sent[1]));
  expect(node.sent).toHaveLength(2);
  const changed = ethers.Transaction.from(node.sent[1]);
  expect(changed.to).toBe(TOKEN);
  expect(changed.value).toBe(0n);
  expect(changed.data).toBe(tokenCalls.encodeFunctionData('transfer', [TO, 2345678n]));
  expect(approvalPrompts).toBe(1);
}
test(
  token_send_through_the_send_review_is_signed_once_without_a_prompt.name,
  token_send_through_the_send_review_is_signed_once_without_a_prompt
);

async function registration_is_released_when_the_send_review_closes_or_unmounts() {
  await restore();
  for (const action of ['close', 'unmount'] as const) {
    let finish!: () => void;
    let started = false;
    let completed = false;
    const holding = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await renderLocal(
      <SendConfirmation
        to={TO}
        amount="0.01"
        chainId={125}
        token={{ symbol: 'PAX', decimals: 18 }}
        onConfirm={async () => {
          started = true;
          await holding;
          completed = true;
        }}
      />
    );
    await press('Send');
    await press('Confirm send');
    expect(started).toBe(true);
    expect(completed).toBe(false);
    if (action === 'close') await press('Close dialog');
    else await renderLocal();
    expect(document.querySelector('dialog')).toBeNull();
    const rejected = expect(
      wallet().send({ to: TO, value: '0.01', decimals: 18 })
    ).rejects.toMatchObject({ code: 4001 });
    await until(() => approval() !== undefined);
    expect(row('To')).toBe(TO);
    expect(row('Amount')).toBe('0.01 PAX');
    expect(node.sent).toHaveLength(0);
    await press('Reject', approval());
    await rejected;
    await act(async () => {
      finish();
      await holding;
    });
    expect(completed).toBe(true);
  }
}
test(
  registration_is_released_when_the_send_review_closes_or_unmounts.name,
  registration_is_released_when_the_send_review_closes_or_unmounts
);
