// @vitest-environment jsdom

import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import type { SessionChannel } from '@/lib/wallet/v2/session';
import { clearPinFormat, markPinFormatSix } from '@/platform/storage/pin-format';
import {
  WalletProvider,
  useWallet,
  type WalletContextValue,
  type PinFormat,
} from './WalletProvider';
import { IdentitySession, type IdentityOptions } from './identity';
import type { IdentityStorage } from './identity-store';
import type { WalletConfig } from './config';
import { EMAIL, EMAIL_CODE, startGateway, type TestGateway } from './test/gateway';

const PIN = '593827';
const LONG_PIN = '59382746';
const PHRASE = `${'test '.repeat(11)}junk`;
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const KEY = 'paxport:v1:pin-format';
const TIME = 1_010_101_010_101;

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

class PageStorage implements IdentityStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let environment: LocalWalletEnvironment;
let page: PageStorage;
let gateway: TestGateway | undefined;
let clients: IdentitySession[];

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

function createIdentity(config: WalletConfig, options: IdentityOptions = {}) {
  const client = IdentitySession.create(config, { ...options, detectSessionInUrl: false });
  clients.push(client);
  return client;
}

async function mount(embedded = false) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        config={embedded ? gateway!.config : null}
        identity={embedded ? undefined : null}
        createIdentity={createIdentity}
        identityStorage={page}
        eventTarget={environment.window}
        local={environment}
        confirm={() => true}
      >
        <Probe />
      </WalletProvider>
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(wallet().status).not.toBe('loading');
  });
}

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  current = null;
}

function emptyDevice() {
  localStorage.clear();
  sessionStorage.clear();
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
    window: new BrowserWindow(),
    document: new BrowserDocument(),
  };
  page = new PageStorage();
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = null;
  current = null;
  gateway = undefined;
  clients = [];
  BrowserChannel.opened = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  emptyDevice();
});

afterEach(async () => {
  await unmount();
  for (const client of clients) client.stop();
  for (const channel of BrowserChannel.opened) channel.close();
  await gateway?.close();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function pin_format_is_six_after_a_create_a_restore_and_an_import_with_a_pin_of_six_digits() {
  for (const operation of ['create', 'restore', 'import'] as const) {
    await mount();
    await act(async () => {
      if (operation === 'create') await wallet().createLocalWallet(PHRASE, PIN);
      else if (operation === 'restore') await wallet().restoreLocalWallet(PHRASE, PIN);
      else await wallet().importLocalKey(SINGLE_KEY, PIN);
    });
    const format: PinFormat = wallet().pinFormat();
    expect(format).toBe('six');
    expect(wallet().status).toBe('ready');
    await unmount();
    await mount();
    expect(wallet().status).toBe('ready');
    expect(wallet().pinFormat()).toBe('six');
    const before = localStorage.getItem(KEY);
    await act(async () => wallet().unlockLocalPin(PIN));
    expect(localStorage.getItem(KEY)).toBe(before);
    clearPinFormat();
    await act(async () => {
      wallet().lockLocal();
      await wallet().unlockLocalPin(PIN);
    });
    expect(wallet().pinFormat()).toBe('free');
    expect(localStorage.getItem(KEY)).toBeNull();
    await unmount();
    emptyDevice();
  }
}

async function pin_format_is_free_after_a_create_with_a_pin_of_seven_of_eight_and_of_twelve_digits() {
  for (const pin of ['5938274', LONG_PIN, '593827465938']) {
    await mount();
    markPinFormatSix();
    await act(async () => wallet().createLocalWallet(PHRASE, pin));
    expect(wallet().status).toBe('ready');
    expect(wallet().pinFormat()).toBe('free');
    expect(localStorage.getItem(KEY)).toBeNull();
    await unmount();
    emptyDevice();
  }
}

async function pin_format_is_free_after_a_change_from_six_digits_to_eight_and_six_after_the_change_back() {
  await mount();
  await act(async () => wallet().createLocalWallet(PHRASE, PIN));
  expect(wallet().pinFormat()).toBe('six');
  await act(async () => wallet().changeLocalPin({ kind: 'pin', pin: PIN }, LONG_PIN));
  expect(wallet().pinFormat()).toBe('free');
  expect(localStorage.getItem(KEY)).toBeNull();
  await act(async () => wallet().changeLocalPin({ kind: 'pin', pin: LONG_PIN }, PIN));
  expect(wallet().pinFormat()).toBe('six');
  await act(async () => wallet().addLocalPasskey({ kind: 'pin', pin: PIN }));
  clearPinFormat();
  await act(async () => wallet().unlockLocalPasskey());
  expect(wallet().status).toBe('ready');
  expect(wallet().pinFormat()).toBe('free');
  expect(localStorage.getItem(KEY)).toBeNull();
}

async function pin_format_is_free_after_the_wallet_of_the_device_is_removed() {
  await mount();
  await act(async () => wallet().createLocalWallet(PHRASE, PIN));
  expect(wallet().pinFormat()).toBe('six');
  await act(async () => wallet().removeLocalWallet({ kind: 'pin', pin: PIN }));
  expect(wallet().hasLocalWallet).toBe(false);
  expect(wallet().pinFormat()).toBe('free');
  expect(localStorage.getItem(KEY)).toBeNull();
}

async function pin_format_is_free_and_the_wallet_call_succeeds_where_the_store_cannot_be_read_or_written() {
  for (const method of ['getItem', 'setItem'] as const) {
    await mount();
    markPinFormatSix();
    const original = Storage.prototype[method];
    const failure = vi.spyOn(Storage.prototype, method).mockImplementation(function (
      this: Storage,
      key: string,
      value?: string
    ) {
      if (key === KEY) throw new Error('Storage unavailable');
      if (method === 'getItem') return (original as Storage['getItem']).call(this, key);
      (original as Storage['setItem']).call(this, key, value!);
      return null;
    });
    await act(async () => {
      await expect(wallet().createLocalWallet(PHRASE, PIN)).resolves.toBeUndefined();
    });
    expect(wallet().status).toBe('ready');
    expect(wallet().hasLocalWallet).toBe(true);
    expect(wallet().error).toBeNull();
    expect(wallet().pinFormat()).toBe('free');
    failure.mockRestore();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(wallet().pinFormat()).toBe('free');
    await unmount();
    emptyDevice();
  }
}

async function pin_format_stored_text_holds_no_digit_of_the_pin() {
  vi.spyOn(Date, 'now').mockReturnValue(TIME);
  let first: string | null = null;
  for (const pin of [PIN, '684729']) {
    await mount();
    await act(async () => wallet().createLocalWallet(PHRASE, pin));
    const stored = localStorage.getItem(KEY);
    expect(wallet().pinFormat()).toBe('six');
    expect(stored).toBe('{"version":1,"writtenAt":1010101010101,"value":"six"}');
    for (const digit of pin) expect(stored).not.toContain(digit);
    if (first !== null) expect(stored).toBe(first);
    first = stored;
    await unmount();
    emptyDevice();
  }
}

async function pin_format_stays_as_it_was_after_a_call_that_fails() {
  await mount();
  await act(async () => wallet().createLocalWallet(PHRASE, PIN));
  for (const format of ['six', 'free'] as const) {
    if (format === 'free') clearPinFormat();
    const before = localStorage.getItem(KEY);
    const calls = [
      [() => wallet().changeLocalPin({ kind: 'pin', pin: '957382' }, LONG_PIN), 'PIN_REFUSED'],
      [() => wallet().createLocalWallet(PHRASE, LONG_PIN), 'WALLET_EXISTS'],
      [
        () =>
          wallet().replaceSecret(
            wallet().localState.accounts[0].secretId,
            { privateKey: SINGLE_KEY },
            LONG_PIN,
            false
          ),
        'REPLACEMENT_CONFIRMATION_REQUIRED',
      ],
      [() => wallet().importLocalKey('invalid key', LONG_PIN, true, true), 'VAULT_REFUSED'],
      [() => wallet().changeLocalPin({ kind: 'pin', pin: PIN }, '59382'), 'VAULT_REFUSED'],
    ] as const;
    for (const [call, error] of calls) {
      await act(async () => {
        await expect(call()).rejects.toThrow(error);
      });
      expect(wallet().pinFormat()).toBe(format);
      expect(localStorage.getItem(KEY)).toBe(before);
    }
  }
}

async function pin_format_follows_the_pin_that_the_lock_of_the_embedded_session_sets() {
  gateway = await startGateway();
  await mount(true);
  await act(async () => wallet().verifyEmailCode(EMAIL, EMAIL_CODE));
  expect(wallet().status).toBe('ready');
  expect(wallet().hasLocalWallet).toBe(false);
  await act(async () => wallet().setEmbeddedLock(PIN));
  expect(wallet().pinFormat()).toBe('six');
  const stored = localStorage.getItem(KEY);
  await act(async () => {
    wallet().lockEmbedded();
    await wallet().unlockEmbeddedPin(PIN);
  });
  expect(localStorage.getItem(KEY)).toBe(stored);
  await act(async () => {
    await expect(wallet().removeEmbeddedLock({ kind: 'pin', pin: '957382' })).rejects.toThrow(
      'PIN_REFUSED'
    );
  });
  expect(localStorage.getItem(KEY)).toBe(stored);
  await act(async () => wallet().removeEmbeddedLock({ kind: 'pin', pin: PIN }));
  expect(wallet().pinFormat()).toBe('free');
  expect(localStorage.getItem(KEY)).toBeNull();
  await act(async () => wallet().setEmbeddedLock(LONG_PIN));
  expect(wallet().pinFormat()).toBe('free');
  await act(async () => wallet().removeEmbeddedLock({ kind: 'pin', pin: LONG_PIN }));
  await act(async () => wallet().createLocalWallet(PHRASE, PIN));
  await act(async () => wallet().connectEmbedded());
  await act(async () => wallet().setEmbeddedLock(PIN));
  expect(wallet().pinFormat()).toBe('six');
  await act(async () => wallet().removeEmbeddedLock({ kind: 'pin', pin: PIN }));
  expect(wallet().pinFormat()).toBe('six');
  expect(wallet().hasLocalWallet).toBe(true);

  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
    this: Storage,
    key: string
  ) {
    if (key === KEY) throw new Error('Storage unavailable');
    return Reflect.apply(originalRemove, this, [key]);
  });
  await act(async () => {
    await expect(
      wallet().changeLocalPin({ kind: 'pin', pin: PIN }, LONG_PIN)
    ).resolves.toBeUndefined();
  });
  expect(wallet().pinFormat()).toBe('free');
  remove.mockRestore();
  expect(wallet().pinFormat()).toBe('free');
}

const originalRemove = Storage.prototype.removeItem;

for (const caseFunction of [
  pin_format_is_six_after_a_create_a_restore_and_an_import_with_a_pin_of_six_digits,
  pin_format_is_free_after_a_create_with_a_pin_of_seven_of_eight_and_of_twelve_digits,
  pin_format_is_free_after_a_change_from_six_digits_to_eight_and_six_after_the_change_back,
  pin_format_is_free_after_the_wallet_of_the_device_is_removed,
  pin_format_is_free_and_the_wallet_call_succeeds_where_the_store_cannot_be_read_or_written,
  pin_format_stored_text_holds_no_digit_of_the_pin,
  pin_format_stays_as_it_was_after_a_call_that_fails,
  pin_format_follows_the_pin_that_the_lock_of_the_embedded_session_sets,
])
  test(caseFunction.name, caseFunction);
