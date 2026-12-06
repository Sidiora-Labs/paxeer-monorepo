import { createRequire } from 'node:module';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { ethers } from 'ethers';
import { isActionableCustody } from '@/domains/custody';
import { createLocalWalletEngine, type LocalWalletEnvironment } from '@/lib/wallet/local';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import type { SessionChannel } from '@/lib/wallet/v2/session';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { IdentitySession, type IdentityOptions } from './identity';
import { createIdentityStorage, type IdentityStorage } from './identity-store';
import { identityStorageKey } from './session';
import { WalletProvider, useWallet, type WalletContextValue } from './WalletProvider';
import {
  ACCESS_TOKEN,
  EMAIL,
  EMAIL_CODE,
  loadConstructions,
  startGateway,
  type TestGateway,
} from './test/gateway';
import type { WalletConfig } from './config';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => { window: Window };
};

const PIN = '593827';
const WRONG_PIN = '957382';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SIGNED_IN = {
  access_token: ACCESS_TOKEN,
  refresh_token: 'renewal',
  token_type: 'bearer',
  expires_in: 3600,
  user: {
    id: 'holder',
    email: EMAIL,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '',
  },
} satisfies Session;

class PageStorage implements IdentityStorage {
  readonly values = new Map<string, string>();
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

class Clock {
  time = 0;
  sequence = 0;
  readonly timers = new Map<number, { at: number; callback: () => void }>();
  readonly now = () => this.time;
  readonly setTimeout = (callback: () => void, delay: number) => {
    const id = ++this.sequence;
    this.timers.set(id, { at: this.time + delay, callback });
    return id;
  };
  readonly clearTimeout = (timer: unknown) => {
    this.timers.delete(Number(timer));
  };
  advance(milliseconds: number) {
    const target = this.time + milliseconds;
    for (;;) {
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    this.time = target;
  }
}

class BrowserChannel extends EventTarget implements SessionChannel {
  static readonly opened = new Set<BrowserChannel>();
  constructor(readonly name: string) {
    super();
    BrowserChannel.opened.add(this);
  }
  postMessage(message: unknown) {
    for (const channel of BrowserChannel.opened) {
      if (channel !== this && channel.name === this.name)
        channel.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }));
    }
  }
  close() {
    BrowserChannel.opened.delete(this);
  }
}

class BrowserWindow extends EventTarget {
  readonly BroadcastChannel = BrowserChannel;
}
class BrowserDocument extends EventTarget {
  hidden = false;
}

class CredentialsDouble implements Pick<CredentialsContainer, 'create' | 'get'> {
  gets = 0;
  private readonly secrets = new Map<string, CryptoKey>();
  private async answer(id: Uint8Array, extensions?: AuthenticationExtensionsClientInputs) {
    const secret = this.secrets.get(ethers.hexlify(id));
    if (!secret) return null;
    const inputs = extensions as AuthenticationExtensionsClientInputs & {
      prf: { eval: { first: Uint8Array<ArrayBuffer> } };
    };
    const first = await crypto.subtle.sign('HMAC', secret, inputs.prf.eval.first);
    return {
      id: ethers.hexlify(id),
      type: 'public-key',
      rawId: new Uint8Array(id).buffer,
      getClientExtensionResults: () => ({ prf: { enabled: true, results: { first } } }),
    };
  }
  async create(options: CredentialCreationOptions = {}): Promise<Credential | null> {
    const id = crypto.getRandomValues(new Uint8Array(16));
    this.secrets.set(
      ethers.hexlify(id),
      await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    );
    return this.answer(id, options.publicKey?.extensions);
  }
  async get(options: CredentialRequestOptions = {}): Promise<Credential | null> {
    ++this.gets;
    const id = options.publicKey?.allowCredentials?.[0]?.id;
    if (!id) return null;
    return this.answer(
      ArrayBuffer.isView(id)
        ? new Uint8Array(id.buffer, id.byteOffset, id.byteLength)
        : new Uint8Array(id),
      options.publicKey?.extensions
    );
  }
}

class IdentityDouble extends IdentitySession {
  renewing = true;
  renewals = 0;
  reads = 0;
  signOuts = 0;
  emails: string[] = [];
  private readonly listeners = new Set<(event: AuthChangeEvent, session: Session | null) => void>();
  constructor(
    config: WalletConfig,
    readonly storage: IdentityStorage
  ) {
    super(
      IdentitySession.create(config, { persistSession: false, detectSessionInUrl: false }).client
    );
  }
  override stop() {
    this.renewing = false;
    super.stop();
  }
  override async session(): Promise<Session | null> {
    ++this.reads;
    const value = await this.storage.getItem(identityStorageKey(gateway.config));
    return value === null ? null : (JSON.parse(value) as Session);
  }
  override readonly gatewayToken = async () => {
    if (!this.renewing) return null;
    const value = await this.session();
    return this.renewing ? (value?.access_token ?? null) : null;
  };
  async renew() {
    if (!this.renewing) return;
    const value = await this.session();
    if (!value || !this.renewing) return;
    ++this.renewals;
    await this.storage.setItem(
      identityStorageKey(gateway.config),
      JSON.stringify({ ...value, refresh_token: `renewal-${this.renewals}` })
    );
  }
  override async sendEmailCode(email: string) {
    this.emails.push(email);
  }
  override async verifyEmailCode(email: string, code: string) {
    if (email !== EMAIL || code !== EMAIL_CODE) throw new Error('EMAIL_CODE_REFUSED');
    await this.storage.setItem(identityStorageKey(gateway.config), JSON.stringify(SIGNED_IN));
    return { id: SIGNED_IN.user.id, email };
  }
  override async signOut() {
    ++this.signOuts;
    await this.storage.removeItem(identityStorageKey(gateway.config));
    for (const listener of this.listeners) listener('SIGNED_OUT', null);
  }
  override onChange(listener: (event: AuthChangeEvent, session: Session | null) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

let gateway: TestGateway;
let dom: InstanceType<typeof JSDOM>;
let root: Root | null;
let current: WalletContextValue | null;
let store: WalletStore;
let page: PageStorage;
let clock: Clock;
let environment: LocalWalletEnvironment;
let credentials: CredentialsDouble;
let clients: IdentityDouble[];
let container: HTMLDivElement;

function Probe() {
  const value = useWallet();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}
function wallet() {
  if (!current) throw new Error('CONTEXT_UNAVAILABLE');
  return current;
}
const createIdentity = (config: WalletConfig, options: IdentityOptions = {}) => {
  if (!options.storage) throw new Error('IDENTITY_STORAGE_REQUIRED');
  const client = new IdentityDouble(config, options.storage);
  clients.push(client);
  return client;
};
function engine() {
  return createLocalWalletEngine(environment, {
    chainId: 125,
    read: async () => {
      throw new Error('READ_UNAVAILABLE');
    },
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
    confirm: () => true,
  });
}
async function seedLock(localWallet = false, passkey = false) {
  const device = engine();
  const vault = await device.vault();
  if (localWallet) await vault.create(PHRASE, PIN);
  page.setItem(identityStorageKey(gateway.config), JSON.stringify(SIGNED_IN));
  const storage = createIdentityStorage(page, { store, vault });
  await storage.enableLock(PIN, identityStorageKey(gateway.config), loadConstructions().address);
  if (passkey) await vault.addPasskey({ kind: 'pin', pin: PIN });
  device.session.lock();
  await device.flush();
  device.session.dispose();
  custodyChoiceRepository.write('embedded');
}
async function mount() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        config={gateway.config}
        createIdentity={createIdentity}
        identityStorage={page}
        local={environment}
        eventTarget={environment.window}
      >
        <Probe />
      </WalletProvider>
    );
  });
}
async function unmount() {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  current = null;
}

beforeEach(async () => {
  dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://wallet.example' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('localStorage', dom.window.localStorage);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  gateway = await startGateway();
  root = null;
  current = null;
  container = dom.window.document.getElementById('root') as HTMLDivElement;
  store = createMemoryStore();
  page = new PageStorage();
  clock = new Clock();
  credentials = new CredentialsDouble();
  clients = [];
  environment = {
    store,
    now: clock.now,
    timers: clock,
    window: new BrowserWindow(),
    document: new BrowserDocument(),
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
  };
});
afterEach(async () => {
  await unmount();
  for (const client of clients) client.stop();
  for (const channel of BrowserChannel.opened) channel.close();
  dom.window.close();
  vi.unstubAllGlobals();
  await gateway.close();
});

async function embedded_mode_starts_locked_and_builds_no_client_before_the_unlock() {
  await seedLock(true, true);
  await mount();
  expect(wallet().status).toBe('locked');
  expect(wallet().address).toBe(loadConstructions().address);
  expect(wallet().identity).toBeNull();
  expect(wallet().wallet).toBeNull();
  expect(clients).toHaveLength(0);
  expect(gateway.requests).toEqual([]);
  expect(wallet().embeddedSession?.kind).toBe('locked');
  expect(isActionableCustody(wallet().embeddedSession!)).toBe(false);
  await act(async () => {
    await expect(wallet().unlockEmbeddedPin(WRONG_PIN)).rejects.toThrow('PIN_REFUSED');
  });
  expect(clients).toHaveLength(0);
  await act(async () => {
    await wallet().unlockEmbeddedPin(PIN);
  });
  expect(wallet().status).toBe('ready');
  expect(clients).toHaveLength(1);
  expect(clients[0].renewing).toBe(true);
  expect(isActionableCustody(wallet().embeddedSession!)).toBe(true);
  await act(async () => wallet().lockEmbedded());
  await unmount();
  clients = [];
  await mount();
  expect(wallet().status).toBe('locked');
  expect(clients).toHaveLength(0);
  const proofs = credentials.gets;
  await act(async () => {
    await wallet().unlockEmbeddedPasskey();
  });
  expect(credentials.gets).toBe(proofs + 1);
  expect(wallet().status).toBe('ready');
  expect(clients).toHaveLength(1);
}

async function embedded_lock_gives_no_token_and_stops_the_renewal() {
  await seedLock();
  await mount();
  await act(async () => {
    await wallet().unlockEmbeddedPin(PIN);
  });
  const first = clients[0];
  const oldWallet = wallet().wallet!;
  const item = await store.get(`vault-session:${identityStorageKey(gateway.config)}`);
  await first.renew();
  expect(await store.get(`vault-session:${identityStorageKey(gateway.config)}`)).not.toEqual(item);
  expect(page.getItem(identityStorageKey(gateway.config))).toBeNull();
  const retainedToken = first.gatewayToken;
  await act(async () => {
    wallet().lockEmbedded();
  });
  expect(wallet().status).toBe('locked');
  expect(wallet().wallet).toBeNull();
  expect(first.renewing).toBe(false);
  expect(await retainedToken()).toBeNull();
  await first.renew();
  expect(first.renewals).toBe(1);
  await expect(oldWallet.signMessage('Approve')).rejects.toThrow();
  await act(async () => {
    await wallet().unlockEmbeddedPin(PIN);
  });
  expect((await clients[1].session())?.refresh_token).toBe('renewal-1');
  await act(async () => {
    clock.advance(15 * 60_000);
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(wallet().status).toBe('locked');
  });
  expect(wallet().status).toBe('locked');
  expect(clients[1].renewing).toBe(false);
  await act(async () => {
    await wallet().unlockEmbeddedPin(PIN);
  });
  const ownChannel = [...BrowserChannel.opened][0];
  const peer = new BrowserChannel(ownChannel.name);
  await act(async () => {
    peer.postMessage({ type: 'lock', reason: 'manual' });
  });
  expect(wallet().status).toBe('locked');
  expect(clients[2].renewing).toBe(false);
}

async function embedded_lost_pin_leads_to_a_new_sign_in_and_deletes_only_the_session() {
  await seedLock(true);
  const local = await store.get('vault-index');
  expect(local).toMatchObject({
    accounts: [{ address: ADDRESS, index: 0 }],
    secrets: [{ kind: 'phrase', fingerprint: ADDRESS }],
  });
  const deviceKey = await store.get('device-key');
  await store.put('other-item', 'retained');
  await mount();
  await act(async () => {
    await wallet().forgetEmbeddedSession();
  });
  expect(wallet().status).toBe('signed-out');
  expect(wallet().mode).toBeNull();
  expect(wallet().embeddedLock).toBeNull();
  expect(custodyChoiceRepository.read()).toBeNull();
  expect(await store.get('embedded-lock')).toBeUndefined();
  expect(await store.get(`vault-session:${identityStorageKey(gateway.config)}`)).toBeUndefined();
  expect(await store.get('vault-index')).toEqual(local);
  expect(await store.get('device-key')).toEqual(deviceKey);
  expect(await store.get('other-item')).toBe('retained');
  await act(async () => {
    await wallet().sendEmailCode(EMAIL);
  });
  expect(clients.at(-1)?.emails).toEqual([EMAIL]);
  await act(async () => {
    await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
  });
  expect(wallet().status).toBe('ready');
  expect(wallet().mode).toBe('embedded');
  const localEngine = engine();
  await (await localEngine.vault()).unlockPin(PIN);
  expect((await (await localEngine.vault()).state()).locked).toBe(false);
  localEngine.session.dispose();
}

async function embedded_lock_is_taken_off_only_after_a_new_proof() {
  await seedLock();
  await mount();
  await act(async () => {
    await wallet().unlockEmbeddedPin(PIN);
  });
  await act(async () => {
    await expect(wallet().removeEmbeddedLock(undefined as never)).rejects.toThrow('PROOF_REQUIRED');
  });
  await act(async () => {
    await expect(wallet().removeEmbeddedLock({ kind: 'pin', pin: WRONG_PIN })).rejects.toThrow(
      'PIN_REFUSED'
    );
  });
  expect(wallet().embeddedLock).not.toBeNull();
  expect(page.getItem(identityStorageKey(gateway.config))).toBeNull();
  await clients[0].renew();
  await act(async () => {
    await wallet().removeEmbeddedLock({ kind: 'pin', pin: PIN });
  });
  expect(wallet().status).toBe('ready');
  expect(wallet().embeddedLock).toBeNull();
  expect(JSON.parse(page.getItem(identityStorageKey(gateway.config))!).refresh_token).toBe(
    'renewal-1'
  );
  expect(await store.get('embedded-lock')).toBeUndefined();
  expect(await store.get('vault-device-lock')).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
  expect(await store.get(`vault-session:${identityStorageKey(gateway.config)}`)).toBeUndefined();
  await act(async () => {
    await wallet().setEmbeddedLock(PIN);
  });
  const client = clients.at(-1)!;
  await act(async () => {
    await wallet().signOut();
  });
  expect(client.signOuts).toBe(1);
  expect(wallet().status).toBe('signed-out');
  expect(await store.get('embedded-lock')).toBeUndefined();
  expect(await store.get(`vault-session:${identityStorageKey(gateway.config)}`)).toBeUndefined();
}

async function embedded_mode_without_a_lock_runs_as_before() {
  page.setItem(identityStorageKey(gateway.config), JSON.stringify(SIGNED_IN));
  await mount();
  expect(clients).toHaveLength(1);
  expect(wallet().embeddedAvailable).toBe(true);
  expect(wallet().status).toBe('signed-out');
  await act(async () => {
    await wallet().connectEmbedded();
  });
  expect(wallet().status).toBe('ready');
  expect(await clients[0].gatewayToken()).toBe(ACCESS_TOKEN);
  await clients[0].renew();
  expect(JSON.parse(page.getItem(identityStorageKey(gateway.config))!).refresh_token).toBe(
    'renewal-1'
  );
  expect(await store.get('embedded-lock')).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
  await act(async () => {
    await expect(wallet().setEmbeddedLock('123456')).rejects.toThrow();
  });
  expect(page.getItem(identityStorageKey(gateway.config))).not.toBeNull();
  await act(async () => {
    await wallet().setEmbeddedLock(PIN);
  });
  expect(wallet().embeddedLock?.address).toBe(wallet().address);
  expect(page.getItem(identityStorageKey(gateway.config))).toBeNull();
  await act(async () => {
    wallet().lockEmbedded();
  });
  expect(wallet().status).toBe('locked');
}

test(
  embedded_mode_starts_locked_and_builds_no_client_before_the_unlock.name,
  embedded_mode_starts_locked_and_builds_no_client_before_the_unlock
);
test(
  embedded_lock_gives_no_token_and_stops_the_renewal.name,
  embedded_lock_gives_no_token_and_stops_the_renewal
);
test(
  embedded_lost_pin_leads_to_a_new_sign_in_and_deletes_only_the_session.name,
  embedded_lost_pin_leads_to_a_new_sign_in_and_deletes_only_the_session
);
test(
  embedded_lock_is_taken_off_only_after_a_new_proof.name,
  embedded_lock_is_taken_off_only_after_a_new_proof
);
test(embedded_mode_without_a_lock_runs_as_before.name, embedded_mode_without_a_lock_runs_as_before);
