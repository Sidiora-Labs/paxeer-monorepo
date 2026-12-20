// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { SendConfirmation } from '@/widgets/send/SendConfirmation';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { IdentitySession } from '@/wallet/identity';
import {
  EMAIL,
  EMAIL_CODE,
  fixtureBody,
  loadConstructions,
  startGateway,
  type TestGateway,
} from '@/wallet/test/gateway';
import { ApprovedWalletProvider } from './ApprovalHost';
import { APPROVAL_INERT_MS } from './host';
import {
  NodeDouble,
  CredentialsDouble,
  BrowserChannel,
  BrowserWindow,
  BrowserDocument,
} from './test-support';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const realSetTimeout = globalThis.setTimeout;

let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let node: NodeDouble;
let environment: LocalWalletEnvironment;
let gateway: TestGateway | null;
let observer: MutationObserver;
let approvalPrompts: number;
let dialogsSeen: number;

function Probe() {
  const value = useWallet();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}
function wallet(): WalletContextValue {
  if (!current) throw new Error('CONTEXT_MISSING');
  return current;
}
beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  root = null;
  current = null;
  gateway = null;
  node = new NodeDouble();
  BrowserChannel.opened = [];
  const browserWindow = new BrowserWindow();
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
    now: () => 0,
    window: browserWindow,
    document: new BrowserDocument(),
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  approvalPrompts = 0;
  dialogsSeen = 0;
  const observedDialogs = new WeakSet<Element>();
  observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const added of record.addedNodes) {
        if (!(added instanceof Element)) continue;
        const dialogs = [
          ...(added.matches('dialog') ? [added] : []),
          ...Array.from(added.querySelectorAll('dialog')),
        ];
        for (const dialog of dialogs) {
          if (observedDialogs.has(dialog)) continue;
          observedDialogs.add(dialog);
          dialogsSeen += 1;
          if (dialog.querySelector('h2')?.textContent === 'Approve request') approvalPrompts += 1;
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  observer.disconnect();
  node.destroy();
  container.remove();
  await gateway?.close();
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
    root ??= createRoot(container);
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
  vi.useFakeTimers();
  await renderLocal();
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  expect(wallet().address).toBe(ADDRESS);
  expect(wallet().mode).toBe('local');
  expect(wallet().status).toBe('ready');
}
function approval(): HTMLDialogElement | undefined {
  return Array.from(document.querySelectorAll('dialog')).find(
    (entry) => entry.querySelector('h2')?.textContent === 'Approve request'
  );
}
async function press(label: string, within: ParentNode = document) {
  const button = Array.from(within.querySelectorAll('button')).find(
    (entry) => entry.textContent === label
  );
  expect(button, label).toBeDefined();
  if (label === 'Approve') await act(async () => vi.advanceTimersByTime(APPROVAL_INERT_MS));
  await act(async () => button!.click());
}

async function reviewed_send_of_a_wallet_that_holds_its_key_is_signed_without_a_prompt() {
  await restore();
  let completed = false;
  let sent: Promise<string> | undefined;
  await renderLocal(
    <SendConfirmation
      to={TO}
      amount="0.01"
      chainId={125}
      token={{ symbol: 'PAX', decimals: 18 }}
      onConfirm={async () => {
        sent = wallet().send({ to: TO, value: '0.01', decimals: 18 });
        await sent;
        completed = true;
      }}
    />
  );
  await press('Send');
  expect(document.querySelectorAll('dialog')).toHaveLength(1);
  await press('Confirm send');
  await until(() => completed);
  expect(sent).toBeDefined();
  expect(await sent).toBe(ethers.keccak256(node.sent[0]));
  expect(approvalPrompts).toBe(0);
  expect(approval()).toBeUndefined();
  expect(node.sent).toHaveLength(1);
  const transaction = ethers.Transaction.from(node.sent[0]);
  expect(transaction.from).toBe(ADDRESS);
  expect(transaction.chainId).toBe(125n);
  expect(transaction.to).toBe(TO);
  expect(transaction.value).toBe(ethers.parseEther('0.01'));

  completed = false;
  await renderLocal(
    <SendConfirmation
      to={TO}
      amount="0.01"
      chainId={125}
      token={{ symbol: 'PAX', decimals: 18 }}
      onConfirm={async () => {
        sent = wallet().send({ to: TO, value: '0.02', decimals: 18 });
        await sent;
        completed = true;
      }}
    />
  );
  await press('Send');
  await press('Confirm send');
  await until(() => approval() !== undefined);
  expect(approval()!.textContent).toContain('0.02 PAX');
  expect(node.sent).toHaveLength(1);
  expect(node.feeCalls).toBe(1);
  expect(completed).toBe(false);
  await press('Approve', approval());
  await until(() => completed);
  expect(node.sent).toHaveLength(2);
  const changed = ethers.Transaction.from(node.sent[1]);
  expect(changed.value).toBe(ethers.parseEther('0.02'));
  expect(changed.from).toBe(ADDRESS);
  expect(approvalPrompts).toBe(1);
}
test(
  reviewed_send_of_a_wallet_that_holds_its_key_is_signed_without_a_prompt.name,
  reviewed_send_of_a_wallet_that_holds_its_key_is_signed_without_a_prompt
);

async function unreviewed_request_of_a_wallet_that_holds_its_key_is_signed_only_after_approval() {
  await restore();
  const text = 'Read this message in full before signing.';
  const signature = wallet().signMessage(text);
  await until(() => approval() !== undefined);
  expect(approval()!.querySelector('pre')?.textContent).toBe(text);
  expect(node.sent).toHaveLength(0);
  await press('Approve', approval());
  expect(ethers.verifyMessage(text, await signature)).toBe(ADDRESS);
  const rejection = expect(wallet().signMessage('Refuse this request')).rejects.toMatchObject({
    code: 4001,
  });
  await until(() => approval() !== undefined);
  await press('Reject', approval());
  await rejection;
  expect(node.sent).toHaveLength(0);
  let transfer!: Promise<string>;
  await act(async () => {
    transfer = wallet().send({ to: TO, value: '0.01' });
  });
  await until(() => approval() !== undefined);
  expect(approval()!.textContent).toContain('0.01 PAX');
  expect(node.sent).toHaveLength(0);
  expect(node.feeCalls).toBe(0);
  await press('Approve', approval());
  expect(await transfer).toBe(ethers.keccak256(node.sent[0]));
  expect(node.sent).toHaveLength(1);
  expect(ethers.Transaction.from(node.sent[0]).from).toBe(ADDRESS);
}
test(
  unreviewed_request_of_a_wallet_that_holds_its_key_is_signed_only_after_approval.name,
  unreviewed_request_of_a_wallet_that_holds_its_key_is_signed_only_after_approval
);

async function managed_wallet_is_never_led_to_the_approval_host() {
  gateway = await startGateway();
  const service = gateway;
  const identity = IdentitySession.create(service.config, {
    persistSession: false,
    detectSessionInUrl: false,
  });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ApprovedWalletProvider
        config={service.config}
        identity={identity}
        eventTarget={new EventTarget()}
      >
        <Probe />
      </ApprovedWalletProvider>
    );
  });
  await until(() => wallet().status === 'signed-out');
  await act(async () => {
    await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
  });
  expect(wallet().mode).toBe('embedded');
  const constructions = loadConstructions();
  let transfer!: Promise<string>;
  let signature = '';
  await act(async () => {
    transfer = wallet().send({ to: constructions.transaction.to, value: '0.001' });
  });
  await until(() => approval() !== undefined);
  await act(async () => {
    await new Promise((resolve) => realSetTimeout(resolve, APPROVAL_INERT_MS));
  });
  const approve = Array.from(approval()!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Approve'
  );
  expect(approve).toBeDefined();
  await act(async () => approve!.click());
  let hash = '';
  await act(async () => {
    hash = await transfer;
    signature = await wallet().signMessage(constructions.message);
  });
  expect(hash).toBe(fixtureBody('default', 'POST', '/v1/wallet/send').tx_hash);
  expect(ethers.verifyMessage(constructions.message, signature)).toBe(constructions.address);
  expect(approvalPrompts).toBe(1);
  expect(dialogsSeen).toBe(1);
  expect(document.querySelector('dialog')).toBeNull();
  await act(async () => {
    await wallet().signOut();
    root!.unmount();
  });
  root = null;
  localStorage.clear();
  const localCalls: ConfirmRequest[] = [];
  const legacyCalls: ConfirmRequest[] = [];
  const props = {
    config: null,
    identity: null,
    eventTarget: environment.window,
    local: environment,
    localReadProvider: node,
    confirm: (request: ConfirmRequest) => {
      legacyCalls.push(request);
      return true;
    },
  };
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        {...props}
        localConfirm={(request) => {
          localCalls.push(request);
          return true;
        }}
      >
        <Probe />
      </WalletProvider>
    );
  });
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  const engineSession = wallet().localSession;
  await act(async () => {
    root!.render(
      <WalletProvider
        {...props}
        localConfirm={(request) => {
          localCalls.push(request);
          return true;
        }}
      >
        <Probe />
      </WalletProvider>
    );
  });
  expect(wallet().localSession).toBe(engineSession);
  expect(
    ethers.verifyMessage('Local confirmation', await wallet().signMessage('Local confirmation'))
  ).toBe(ADDRESS);
  expect(localCalls.map((request) => request.method)).toEqual(['personal_sign']);
  expect(legacyCalls).toHaveLength(0);
  expect(approvalPrompts).toBe(1);
  expect(dialogsSeen).toBe(1);
  expect(document.querySelector('dialog')).toBeNull();
}
test(
  managed_wallet_is_never_led_to_the_approval_host.name,
  managed_wallet_is_never_led_to_the_approval_host
);
