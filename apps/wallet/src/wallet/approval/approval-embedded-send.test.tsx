// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest, WalletTransaction } from '@sidioralabs/paxeer-wallet';
import { useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { IdentitySession } from '@/wallet/identity';
import {
  EMAIL,
  EMAIL_CODE,
  fixtureBody,
  startGateway,
  type TestGateway,
} from '@/wallet/test/gateway';
import { ApprovalHost, ApprovedWalletProvider } from './ApprovalHost';
import { APPROVAL_INERT_MS, type createApprovalHost } from './host';

const TO = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x2222222222222222222222222222222222222222';
const tokenCalls = new ethers.Interface(['function transfer(address to, uint256 amount)']);
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let gateway: TestGateway;
let localConfirm: ReturnType<typeof createApprovalHost>['confirm'];

function Probe() {
  const value = useWallet();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  root = null;
  current = null;
  gateway = await startGateway();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  await gateway.close();
});

function wallet(): WalletContextValue {
  if (!current) throw new Error('The wallet context is unavailable.');
  return current;
}

async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error('The wallet did not reach the requested state.');
}

async function mount() {
  const identity = IdentitySession.create(gateway.config, {
    persistSession: false,
    detectSessionInUrl: false,
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StrictMode>
        <ApprovalHost>
          {(confirm) => {
            localConfirm = confirm;
            return null;
          }}
        </ApprovalHost>
        <ApprovedWalletProvider
          config={gateway.config}
          identity={identity}
          eventTarget={new EventTarget()}
        >
          <Probe />
        </ApprovedWalletProvider>
      </StrictMode>
    );
  });
  await until(() => wallet().status === 'signed-out');
  await act(async () => {
    await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
  });
  expect(wallet().mode).toBe('embedded');
  expect(wallet().status).toBe('ready');
}

function dialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  expect(dialogs).toHaveLength(1);
  expect(dialogs[0].querySelector('h2')?.textContent).toBe('Approve request');
  return dialogs[0];
}

function rows(): Record<string, string> {
  return Object.fromEntries(
    Array.from(dialog().querySelectorAll('dt'), (term) => [
      term.textContent!,
      term.nextElementSibling!.textContent!,
    ])
  );
}

async function press(label: 'Approve' | 'Reject' | 'Close dialog') {
  if (label === 'Approve') {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, APPROVAL_INERT_MS));
    });
  }
  const button = Array.from(dialog().querySelectorAll('button')).find(
    (entry) => entry.textContent === label || entry.getAttribute('aria-label') === label
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

function posts() {
  return gateway.requests.filter(
    (entry) => entry.method === 'POST' && entry.path === '/v1/wallet/send'
  );
}

function request(tx: WalletTransaction): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [
      {
        from: wallet().address,
        to: tx.to,
        value: ethers.toQuantity(tx.value ?? 0n),
        data: tx.data,
        chainId: ethers.toQuantity(tx.chainId!),
        gas: ethers.toQuantity(tx.gas!),
        maxFeePerGas: ethers.toQuantity(tx.maxFeePerGas!),
        maxPriorityFeePerGas: ethers.toQuantity(tx.maxPriorityFeePerGas!),
        nonce: ethers.toQuantity(tx.nonce!),
      },
    ],
  };
}

async function embedded_send_waits_for_approval() {
  await mount();
  const transactions: WalletTransaction[] = [
    { to: TO, value: ethers.parseEther('0.001') },
    { to: TOKEN, data: tokenCalls.encodeFunctionData('transfer', [TO, 123456n]) as `0x${string}` },
  ];
  for (const [index, transfer] of transactions.entries()) {
    const tx: WalletTransaction = {
      ...transfer,
      chainId: 125,
      gas: 75000n,
      maxFeePerGas: 2000000000n,
      maxPriorityFeePerGas: 1000000000n,
      nonce: index,
    };
    let onDevice!: Promise<boolean>;
    await act(async () => {
      onDevice = localConfirm(request(tx));
    });
    const expected = rows();
    await press('Reject');
    await expect(onDevice).resolves.toBe(false);

    let sent!: Promise<string>;
    let settled = false;
    await act(async () => {
      sent = wallet().sendTransaction(tx);
      void sent.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
    });
    await until(() => document.querySelector('dialog') !== null);
    expect(rows()).toEqual(expected);
    expect(rows()).toMatchObject({
      Account: wallet().address,
      To: tx.to,
      Network: 'Paxeer (125)',
      'Network fee': '0.00015 PAX',
      'Gas limit': '75000',
      Nonce: String(index),
    });
    if (index === 0) expect(rows().Amount).toBe('0.001 PAX');
    else expect(rows()).toMatchObject({ Recipient: TO, 'Token amount': '123456 raw units' });
    const approve = Array.from(dialog().querySelectorAll('button')).find(
      (entry) => entry.textContent === 'Approve'
    )!;
    expect(approve.disabled).toBe(true);
    await act(async () => approve.click());
    expect(posts()).toHaveLength(index);
    expect(settled).toBe(false);
    await press('Approve');
    await expect(sent).resolves.toBe(fixtureBody('default', 'POST', '/v1/wallet/send').tx_hash);
    expect(posts()).toHaveLength(index + 1);
    expect(posts()[index].body).toMatchObject({
      tx: {
        to: tx.to,
        chainId: 125,
        gas: '75000',
        nonce: index,
        ...(index === 0 ? { value: '1000000000000000' } : { data: tx.data }),
      },
    });
    expect(document.querySelector('dialog')).toBeNull();
  }
}
test(embedded_send_waits_for_approval.name, embedded_send_waits_for_approval);

async function embedded_refusal_posts_nothing() {
  await mount();
  for (const action of ['Reject', 'Close dialog', 'unmount'] as const) {
    let sent!: Promise<string>;
    await act(async () => {
      sent = wallet().send({ to: TO, value: '0.001' });
    });
    const refused = expect(sent).rejects.toMatchObject({ code: 4001 });
    await until(() => document.querySelector('dialog') !== null);
    expect(posts()).toEqual([]);
    if (action === 'unmount') {
      await act(async () => root!.unmount());
      root = null;
    } else {
      await press(action);
    }
    await refused;
    expect(posts()).toEqual([]);
    expect(document.querySelector('dialog')).toBeNull();
    if (action !== 'unmount') expect(wallet().status).toBe('ready');
  }
}
test(embedded_refusal_posts_nothing.name, embedded_refusal_posts_nothing);
