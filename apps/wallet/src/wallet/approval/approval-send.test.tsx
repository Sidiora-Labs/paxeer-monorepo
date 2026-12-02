// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest, RequestArguments } from '@paxeer/wallet';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import type { SessionChannel } from '@/lib/wallet/v2/session';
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

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';

class NodeDouble extends ethers.JsonRpcProvider {
  readonly calls: RequestArguments[] = [];
  readonly sent: string[] = [];
  feeCalls = 0;

  constructor() {
    super('http://localhost', 125, { staticNetwork: true });
  }

  override async send(
    method: string,
    params: readonly unknown[] | Record<string, unknown>
  ): Promise<unknown> {
    this.calls.push({ method, params });
    switch (method) {
      case 'eth_getBalance':
        return '0x2a';
      case 'eth_getTransactionCount':
        return '0x0';
      case 'eth_estimateGas':
        return '0x5208';
      case 'eth_sendRawTransaction': {
        if (!Array.isArray(params) || typeof params[0] !== 'string')
          throw new Error('TRANSACTION_REQUIRED');
        this.sent.push(params[0]);
        return ethers.keccak256(params[0]);
      }
      default:
        throw new Error('READ_UNAVAILABLE');
    }
  }

  override async getFeeData(): Promise<ethers.FeeData> {
    this.feeCalls += 1;
    return new ethers.FeeData(null, 200_000_000_000n, 100_000_000_000n);
  }
}

class CredentialsDouble implements Pick<CredentialsContainer, 'create' | 'get'> {
  creates = 0;
  gets = 0;
  readonly secrets = new Map<string, CryptoKey>();

  private async answer(id: Uint8Array, extensions?: AuthenticationExtensionsClientInputs) {
    const secret = this.secrets.get(ethers.hexlify(id));
    if (!secret) return null;
    const { prf } = extensions as AuthenticationExtensionsClientInputs & {
      prf: { eval: { first: Uint8Array<ArrayBuffer> } };
    };
    const first = await crypto.subtle.sign('HMAC', secret, prf.eval.first);
    return {
      id: ethers.hexlify(id),
      type: 'public-key',
      rawId: new Uint8Array(id).buffer,
      getClientExtensionResults: () => ({ prf: { enabled: true, results: { first } } }),
    };
  }

  async create(options: CredentialCreationOptions = {}): Promise<Credential | null> {
    this.creates += 1;
    const id = crypto.getRandomValues(new Uint8Array(16));
    this.secrets.set(
      ethers.hexlify(id),
      await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    );
    return this.answer(id, options.publicKey?.extensions);
  }

  async get(options: CredentialRequestOptions = {}): Promise<Credential | null> {
    this.gets += 1;
    const id = options.publicKey?.allowCredentials?.[0]?.id;
    if (!id) return null;
    const bytes = ArrayBuffer.isView(id)
      ? new Uint8Array(id.buffer, id.byteOffset, id.byteLength)
      : new Uint8Array(id);
    return this.answer(bytes, options.publicKey?.extensions);
  }
}

class BrowserChannel extends EventTarget implements SessionChannel {
  static opened: BrowserChannel[] = [];
  closed = false;
  constructor(readonly name: string) {
    super();
    BrowserChannel.opened.push(this);
  }
  readonly messages: unknown[] = [];
  postMessage(message: unknown): void {
    this.messages.push(structuredClone(message));
    for (const channel of BrowserChannel.opened) {
      if (channel !== this && !channel.closed && channel.name === this.name) {
        channel.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }));
      }
    }
  }
  close(): void {
    this.closed = true;
  }
}

class BrowserWindow extends EventTarget {
  readonly BroadcastChannel = BrowserChannel;
}
class BrowserDocument extends EventTarget {
  hidden = false;
}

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
  vi.unstubAllGlobals();
});
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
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
  let hash = '';
  let signature = '';
  await act(async () => {
    hash = await wallet().send({ to: constructions.transaction.to, value: '0.001' });
    signature = await wallet().signMessage(constructions.message);
  });
  expect(hash).toBe(fixtureBody('default', 'POST', '/v1/wallet/send').tx_hash);
  expect(ethers.verifyMessage(constructions.message, signature)).toBe(constructions.address);
  expect(dialogsSeen).toBe(0);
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
  expect(dialogsSeen).toBe(0);
}
test(
  managed_wallet_is_never_led_to_the_approval_host.name,
  managed_wallet_is_never_led_to_the_approval_host
);
