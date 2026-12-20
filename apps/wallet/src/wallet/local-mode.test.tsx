// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, StrictMode, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest, RequestArguments, TypedDataPayload } from '@sidioralabs/paxeer-wallet';
import { isActionableCustody } from '@/domains/custody';
import { ROUTE_POLICIES, type CustodyMode } from '@/domains/shell';
import type { WalletKind } from '@/lib/wallet/ports/IWallet';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import type { SessionChannel } from '@/lib/wallet/v2/session';
import { custodyChoiceRepository, localIdleRepository } from '@/platform/storage/repositories';
import {
  resetStorageForLifecycle,
  storageCatalog,
  StorageCorruptionError,
} from '@/platform/storage/registry';
import {
  WalletProvider,
  WalletNotReadyError,
  useWallet,
  useWalletState,
  walletAccount,
  type WalletContextValue,
  type WalletState,
} from './WalletProvider';
import { announceInjected, INJECTED_UUID } from './test/injected';

const PIN = '593827';
const NEXT_PIN = '684729';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const SINGLE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const TO = '0x1111111111111111111111111111111111111111';
const TYPED = {
  domain: { name: 'Device wallet', chainId: 125 },
  types: { Note: [{ name: 'text', type: 'string' }] },
  primaryType: 'Note',
  message: { text: 'Approve this message' },
} satisfies TypedDataPayload;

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
let facade: WalletState | null;
let store: WalletStore;
let credentials: CredentialsDouble;
let node: NodeDouble;
let browserWindow: BrowserWindow;
let browserDocument: BrowserDocument;
let environment: LocalWalletEnvironment;
let approvals: ConfirmRequest[];
let approved: boolean;
let time: number;

function Probe() {
  const value = useWallet();
  const state = useWalletState();
  useLayoutEffect(() => {
    current = value;
    facade = state;
  });
  return null;
}

function wallet(): WalletContextValue {
  if (!current) throw new Error('CONTEXT_MISSING');
  return current;
}

async function mount(strict = false) {
  await act(async () => {
    root = createRoot(container);
    const tree = (
      <WalletProvider
        config={null}
        identity={null}
        eventTarget={browserWindow}
        local={environment}
        localReadProvider={node}
        confirm={(request) => {
          approvals.push(request);
          return approved;
        }}
      >
        <Probe />
      </WalletProvider>
    );
    root.render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  });
}

async function unmount() {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  current = null;
  facade = null;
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
  facade = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  store = createMemoryStore();
  credentials = new CredentialsDouble();
  node = new NodeDouble();
  browserWindow = new BrowserWindow();
  browserDocument = new BrowserDocument();
  BrowserChannel.opened = [];
  time = 0;
  environment = {
    store,
    browser: {
      credentials,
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
    now: () => time,
    window: browserWindow,
    document: browserDocument,
  };
  approvals = [];
  approved = true;
});

afterEach(async () => {
  await unmount();
  node.destroy();
  container.remove();
  vi.unstubAllGlobals();
});

async function provider_offers_the_local_mode_beside_the_two_others() {
  const { stop } = announceInjected(browserWindow);
  try {
    await mount();
    expect(wallet().status).toBe('signed-out');
    expect(wallet().localAvailable).toBe(true);
    expect(wallet().hasLocalWallet).toBe(false);
    expect(wallet().connectEmbedded).toBeTypeOf('function');
    expect(wallet().connectInjected).toBeTypeOf('function');
    expect(wallet().injected.map((detail) => detail.info.uuid)).toEqual([INJECTED_UUID]);
    const modes: CustodyMode[] = ['embedded', 'injected', 'local'];
    const kinds: WalletKind[] = ['embedded', 'injected', 'local'];
    expect(kinds).toEqual(modes);
    expect(modes.map((mode) => walletAccount(mode, ADDRESS, null).kind)).toEqual([
      'managed',
      'injected',
      'local',
    ]);
    expect(ROUTE_POLICIES.send.custody).toEqual(modes);
    let phrase = '';
    await act(async () => {
      phrase = await wallet().generateLocalPhrase();
    });
    expect(phrase.split(' ')).toHaveLength(12);
    await act(async () => {
      await wallet().createLocalWallet(phrase, PIN);
    });
    expect(wallet().status).toBe('ready');
    expect(wallet().mode).toBe('local');
    expect(wallet().hasLocalWallet).toBe(true);
    expect(wallet().wallet?.info?.name).toBe('Wallet on this device');
    expect(wallet().localSession?.snapshot.locked).toBe(false);
    const session = wallet().localSession;
    expect(session && isActionableCustody(session)).toBe(true);
    expect(facade?.activeAccount?.kind).toBe('local');
    const address = wallet().address;
    expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    const signature = await wallet().signMessage('Approve this message');
    expect(ethers.verifyMessage('Approve this message', signature)).toBe(address);
    const typedSignature = await wallet().signTypedData(TYPED);
    expect(ethers.verifyTypedData(TYPED.domain, TYPED.types, TYPED.message, typedSignature)).toBe(
      address
    );
    expect(
      await wallet().wallet?.provider.request({
        method: 'eth_getBalance',
        params: [address, 'latest'],
      })
    ).toBe('0x2a');
    const hash = await wallet().send({ to: TO, value: '0.01' });
    expect(hash).toBe(ethers.keccak256(node.sent[0]));
    const sent = ethers.Transaction.from(node.sent[0]);
    expect(sent.from).toBe(address);
    expect(sent.chainId).toBe(125n);
    expect(sent.value).toBe(ethers.parseEther('0.01'));
    expect(sent.maxFeePerGas).toBe(200_000_000_000n);
    expect(sent.maxPriorityFeePerGas).toBe(100_000_000_000n);
    expect(node.feeCalls).toBe(1);
    expect(approvals.map((request) => request.method)).toEqual([
      'personal_sign',
      'eth_signTypedData_v4',
      'eth_sendTransaction',
    ]);
    approved = false;
    await expect(wallet().signMessage('Refuse this message')).rejects.toMatchObject({ code: 4001 });
    expect(node.sent).toHaveLength(1);
    expect(BrowserChannel.opened).toHaveLength(1);
  } finally {
    stop();
  }
}

test(
  provider_offers_the_local_mode_beside_the_two_others.name,
  provider_offers_the_local_mode_beside_the_two_others
);

async function provider_starts_locked_where_the_device_holds_a_wallet() {
  await mount();
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  expect(wallet().address).toBe(ADDRESS);
  expect(wallet().status).toBe('ready');
  await act(async () => wallet().lockLocal());
  await unmount();
  expect(custodyChoiceRepository.read()).toBe('local');
  await mount(true);
  expect(wallet().mode).toBe('local');
  expect(wallet().status).toBe('locked');
  expect(wallet().address).toBe(ADDRESS);
  expect(wallet().chainId).toBe(125);
  expect(wallet().wallet).toBeNull();
  expect(wallet().localState).toMatchObject({
    hasWallet: true,
    locked: true,
    hasPasskey: false,
    waitSeconds: 0,
  });
  expect(wallet().localSession?.snapshot.locked).toBe(true);
  expect(await wallet().localSession?.capabilities.getReceiveAddress()).toBe(ADDRESS);
  expect(facade?.hasWallet).toBe(true);
  expect(facade?.activeAccount?.kind).toBe('local');
  const session = wallet().localSession;
  expect(session && isActionableCustody(session)).toBe(false);
  expect(() => wallet().signer(node)).toThrow(WalletNotReadyError);
  expect(node.calls).toEqual([]);
  expect(credentials.gets).toBe(0);
  expect(BrowserChannel.opened.filter((channel) => !channel.closed)).toHaveLength(1);
  await act(async () => {
    await wallet().unlockLocalPin(PIN);
  });
  expect(wallet().status).toBe('ready');
  expect(
    ethers.verifyMessage('Restored wallet', await wallet().signMessage('Restored wallet'))
  ).toBe(ADDRESS);
}

test(
  provider_starts_locked_where_the_device_holds_a_wallet.name,
  provider_starts_locked_where_the_device_holds_a_wallet
);

async function provider_rejects_every_signature_while_locked() {
  await mount();
  await act(async () => {
    await wallet().importLocalKey(SINGLE_KEY, PIN);
  });
  expect(wallet().address).toBe(SINGLE_ADDRESS);
  let key = '';
  await wallet().showLocalKey({ kind: 'pin', pin: PIN }, (value) => {
    key = value;
  });
  expect(key).toBe(`0x${SINGLE_KEY}`);
  await expect(wallet().showLocalPhrase({ kind: 'pin', pin: PIN }, () => {})).rejects.toMatchObject(
    { code: 'PHRASE_UNAVAILABLE' }
  );
  const retainedWallet = wallet().wallet!;
  const retainedSigner = wallet().signer(node);
  const beforeLockEpoch = wallet().writeEpoch;
  await act(async () => {
    wallet().lockLocal();
  });
  expect(wallet().status).toBe('locked');
  expect(wallet().wallet).toBeNull();
  expect(wallet().isWriteCurrent(beforeLockEpoch, SINGLE_ADDRESS, 125)).toBe(false);
  await expect(wallet().sendTransaction({ to: TO, value: 1n })).rejects.toThrow(
    WalletNotReadyError
  );
  await expect(wallet().send({ to: TO, value: '1' })).rejects.toThrow(WalletNotReadyError);
  await expect(wallet().signMessage('Locked message')).rejects.toThrow(WalletNotReadyError);
  await expect(wallet().signTypedData(TYPED)).rejects.toThrow(WalletNotReadyError);
  expect(() => wallet().signer(node)).toThrow(WalletNotReadyError);
  await expect(retainedWallet.signMessage('Locked message')).rejects.toThrow();
  await expect(retainedWallet.signTypedData(TYPED)).rejects.toThrow();
  await expect(retainedWallet.sendTransaction({ to: TO, value: 1n })).rejects.toThrow();
  await expect(retainedSigner.signMessage('Locked message')).rejects.toThrow();
  expect(approvals).toEqual([]);
  expect(node.sent).toEqual([]);
  await act(async () => {
    await wallet().unlockLocalPin(PIN);
  });
  expect(wallet().status).toBe('ready');
  await expect(retainedWallet.signMessage('Previous session')).rejects.toThrow();
  await act(async () => {
    wallet().setLocalIdleMinutes(5);
  });
  expect(wallet().localIdleMinutes).toBe(5);
  expect(localIdleRepository.read()).toBe(5);
  time += 5 * 60_000;
  await act(async () => {
    await expect(wallet().signMessage('Expired session')).rejects.toThrow();
  });
  expect(wallet().status).toBe('locked');
  expect(wallet().localSession?.snapshot.locked).toBe(true);
  expect(node.sent).toEqual([]);
  await act(async () => {
    await wallet().unlockLocalPin(PIN);
  });
  await act(async () => {
    browserWindow.dispatchEvent(new Event('pagehide'));
  });
  expect(wallet().status).toBe('ready');
  expect(await store.get('vault-kept-session')).toBeDefined();
  expect(custodyChoiceRepository.read()).toBe('local');
}

test(
  provider_rejects_every_signature_while_locked.name,
  provider_rejects_every_signature_while_locked
);

async function provider_sign_out_keeps_the_wallet_and_clears_the_stored_choice() {
  const { stop } = announceInjected(browserWindow);
  try {
    await mount();
    await act(async () => {
      await wallet().restoreLocalWallet(PHRASE, PIN);
    });
    const sealed = await store.get('vault-index');
    await act(async () => {
      await wallet().signOut();
    });
    expect(wallet().status).toBe('signed-out');
    expect(wallet().address).toBeNull();
    expect(wallet().wallet).toBeNull();
    expect(wallet().hasLocalWallet).toBe(true);
    expect(wallet().localState.locked).toBe(true);
    expect(custodyChoiceRepository.read()).toBeNull();
    expect(await store.get('vault-index')).toEqual(sealed);
    expect(await store.get('device-key')).toBeDefined();
    await act(async () => {
      await wallet().connectLocal();
    });
    expect(wallet().status).toBe('locked');
    expect(wallet().address).toBe(ADDRESS);
    expect(custodyChoiceRepository.read()).toBe('local');
    await act(async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await expect(wallet().unlockLocalPin('957382')).rejects.toMatchObject({
          code: 'PIN_REFUSED',
        });
      }
    });
    expect(wallet().status).toBe('locked');
    expect(wallet().localState.waitSeconds).toBe(30);
    await act(async () => {
      await expect(wallet().unlockLocalPin(PIN)).rejects.toMatchObject({ code: 'PIN_WAITING' });
    });
    time += 30_000;
    await act(async () => {
      await wallet().refreshLocalState();
    });
    expect(wallet().localState.waitSeconds).toBe(0);
    await act(async () => {
      await wallet().unlockLocalPin(PIN);
    });
    let revealed = '';
    await expect(
      wallet().showLocalPhrase({ kind: 'pin', pin: '957382' }, (phrase) => {
        revealed = phrase;
      })
    ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
    expect(revealed).toBe('');
    await wallet().showLocalPhrase({ kind: 'pin', pin: PIN }, (phrase) => {
      revealed = phrase;
    });
    expect(revealed).toBe(PHRASE);
    await act(async () => {
      await wallet().addLocalPasskey({ kind: 'pin', pin: PIN });
    });
    expect(wallet().status).toBe('ready');
    expect(wallet().localState.hasPasskey).toBe(true);
    expect(credentials.creates).toBe(1);
    await act(async () => {
      await wallet().unlockLocalPasskey();
    });
    expect(wallet().status).toBe('ready');
    expect(credentials.gets).toBe(1);
    await act(async () => {
      await wallet().changeLocalPin({ kind: 'passkey' }, NEXT_PIN);
    });
    expect(wallet().status).toBe('ready');
    expect(credentials.gets).toBe(2);
    await act(async () => {
      await wallet().removeLocalPasskey({ kind: 'pin', pin: NEXT_PIN });
    });
    expect(wallet().localState.hasPasskey).toBe(false);
    await act(async () => {
      await wallet().unlockLocalPin(NEXT_PIN);
    });
    await act(async () => {
      await wallet().connectInjected(INJECTED_UUID);
    });
    expect(wallet().mode).toBe('injected');
    expect(custodyChoiceRepository.read()).toBe('injected');
    expect(wallet().hasLocalWallet).toBe(true);
    expect(wallet().localState.locked).toBe(false);
    expect(await store.get('vault-index')).toBeDefined();
    await act(async () => {
      await wallet().connectLocal();
    });
    expect(wallet().status).toBe('ready');
    expect(wallet().address).toBe(ADDRESS);
    expect(custodyChoiceRepository.read()).toBe('local');
    await act(async () => {
      await wallet().removeLocalWallet({ kind: 'pin', pin: NEXT_PIN });
    });
    expect(wallet().status).toBe('signed-out');
    expect(wallet().hasLocalWallet).toBe(false);
    expect(custodyChoiceRepository.read()).toBeNull();
    expect(await store.get('vault-index')).toBeUndefined();
    expect(await store.get('pin-attempts')).toBeUndefined();
    expect(await store.get('device-key')).toBeUndefined();
    expect(BrowserChannel.opened).toHaveLength(1);
  } finally {
    stop();
  }
}

test(
  provider_sign_out_keeps_the_wallet_and_clears_the_stored_choice.name,
  provider_sign_out_keeps_the_wallet_and_clears_the_stored_choice
);

function stored_choice_takes_the_value_local_and_refuses_an_unknown_value() {
  for (const choice of ['embedded', 'injected', 'local'] as const) {
    expect(custodyChoiceRepository.write(choice).persisted).toBe(true);
    expect(custodyChoiceRepository.read()).toBe(choice);
  }
  const key = custodyChoiceRepository.registration.key;
  for (const former of ['self-custody', 'funded']) {
    localStorage.setItem(key, JSON.stringify({ version: 1, writtenAt: 1, value: former }));
    expect(custodyChoiceRepository.read()).toBeNull();
  }
  localStorage.setItem(key, JSON.stringify({ version: 1, writtenAt: 1, value: 'unknown' }));
  expect(() => custodyChoiceRepository.read()).toThrow(StorageCorruptionError);
  expect(localIdleRepository.read()).toBe(15);
  for (const minutes of [5, 15, 30, 60] as const) {
    expect(localIdleRepository.write(minutes).value).toBe(minutes);
    expect(localIdleRepository.read()).toBe(minutes);
  }
  const idle = localIdleRepository.registration;
  expect(storageCatalog().filter((entry) => entry.id === idle.id)).toEqual([
    expect.objectContaining({
      owner: 'local-wallet',
      schema: '5 | 15 | 30 | 60',
      version: 1,
      area: 'local',
      corruption: 'fail-closed',
      prohibitedData: expect.arrayContaining(['mnemonic', 'private key']),
    }),
  ]);
  localStorage.setItem(idle.key, JSON.stringify({ version: 1, writtenAt: 1, value: 2 }));
  expect(() => localIdleRepository.read()).toThrow(StorageCorruptionError);
  localIdleRepository.write(15);
  custodyChoiceRepository.write('local');
  resetStorageForLifecycle('custody-switch');
  expect(custodyChoiceRepository.read()).toBeNull();
  expect(localIdleRepository.read()).toBe(15);
  resetStorageForLifecycle('account-removal');
  expect(localIdleRepository.read()).toBe(15);
}

test(
  stored_choice_takes_the_value_local_and_refuses_an_unknown_value.name,
  stored_choice_takes_the_value_local_and_refuses_an_unknown_value
);
