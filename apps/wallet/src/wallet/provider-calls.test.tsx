// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { VAULT_INDEX_KEY } from '@/lib/wallet/v2/accounts';
import { markPinFormatSix } from '@/platform/storage/pin-format';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { IdentitySession } from './identity';
import {
  WalletProvider,
  useWallet,
  type WalletContextValue,
  type WalletProviderProps,
} from './WalletProvider';
import { EMAIL, EMAIL_CODE, startGateway, type TestGateway } from './test/gateway';

const PIN = '593827';
const WRONG_PIN = '957382';
const LONG_PIN = '59382746';
const PHRASE = `${'test '.repeat(11)}junk`;
const SINGLE_KEY = `${'0'.repeat(63)}1`;
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let store: ReturnType<typeof createMemoryStore>;
let now: number;
let gateway: TestGateway | undefined;
const identities: IdentitySession[] = [];

function wallet(): WalletContextValue {
  if (!current) throw new Error('Wallet context is unavailable');
  return current;
}

function Probe() {
  const value = useWallet();
  useLayoutEffect(() => {
    current = value;
  });
  return null;
}

async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error('Wallet state did not settle');
}

async function mount(props: Partial<WalletProviderProps> = {}) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        config={null}
        identity={null}
        eventTarget={new EventTarget()}
        local={{ store, now: () => now }}
        {...props}
      >
        <Probe />
      </WalletProvider>
    );
  });
  await until(() => wallet().status !== 'loading' && wallet().status !== 'connecting');
}

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  current = null;
}

async function restore() {
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
}

async function addAccounts() {
  const first = wallet().activeAccount!;
  await act(async () => {
    await wallet().addDerivedAccount(first.secretId!, 'Savings');
    await wallet().addKeyAccount(SINGLE_KEY, undefined, 'Imported');
    await wallet().addPhraseAccount({ generate: true }, undefined, 'Separate');
  });
  return wallet().accounts.filter((account) => account.mode === 'local');
}

function createIdentity(...args: Parameters<typeof IdentitySession.create>) {
  const identity = IdentitySession.create(args[0], { ...args[1], detectSessionInUrl: false });
  identities.push(identity);
  return identity;
}

async function embeddedProps(): Promise<Partial<WalletProviderProps>> {
  gateway = await startGateway();
  return {
    config: gateway.config,
    identity: undefined,
    createIdentity,
    identityStorage: window.localStorage,
  };
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.clear();
  window.sessionStorage.clear();
  store = createMemoryStore();
  now = 100_000;
  root = null;
  current = null;
  gateway = undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await unmount();
  for (const identity of identities.splice(0)) identity.stop();
  await gateway?.close();
  container.remove();
  vi.unstubAllGlobals();
});

async function stored_pin_length_reads_the_format_of_the_vault() {
  await mount();
  await restore();
  expect(await wallet().storedPinLength()).toBe(6);
  await act(async () => {
    await wallet().changeLocalPin({ kind: 'pin', pin: PIN }, LONG_PIN);
    await wallet().unlockLocalPin(LONG_PIN);
  });
  const accounts = await addAccounts();
  markPinFormatSix();
  expect(wallet().pinFormat()).toBe('six');
  for (const account of accounts) {
    await act(async () => wallet().switchAccount(account.id));
    expect(await wallet().storedPinLength()).toBe(8);
  }
  await unmount();
  await mount();
  expect(wallet().status).toBe('locked');
  expect(await wallet().storedPinLength()).toBe(8);
  const record = (await store.get<{ id: string; lock: unknown; pinLength?: number }>(
    'vault-device-lock'
  ))!;
  const { pinLength: _length, ...legacy } = record;
  await store.put('vault-device-lock', legacy);
  expect(await wallet().storedPinLength()).toBeNull();
  await act(async () => wallet().changeLocalPin({ kind: 'pin', pin: LONG_PIN }, PIN));
  expect(await wallet().storedPinLength()).toBe(6);
}

async function pin_attempts_remaining_counts_down_and_resets_on_unlock() {
  await mount();
  await restore();
  await addAccounts();
  await act(async () => wallet().lockLocal());
  expect(await wallet().pinAttemptsRemaining()).toBe(5);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await act(async () => {
      await expect(wallet().unlockLocalPin(WRONG_PIN)).rejects.toMatchObject({
        code: 'PIN_REFUSED',
      });
    });
    expect(await wallet().pinAttemptsRemaining()).toBe(5 - attempt);
    if (attempt === 2) {
      await unmount();
      await mount();
      expect(await wallet().pinAttemptsRemaining()).toBe(3);
    }
  }
  expect(wallet().localState.waitSeconds).toBe(30);
  await act(async () => {
    await expect(wallet().unlockLocalPin(PIN)).rejects.toMatchObject({ code: 'PIN_WAITING' });
  });
  expect(await wallet().pinAttemptsRemaining()).toBe(0);
  now += 30_000;
  expect(await wallet().pinAttemptsRemaining()).toBe(1);
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().status).toBe('ready');
  expect(await wallet().pinAttemptsRemaining()).toBe(5);
  for (const account of wallet().accounts) {
    await act(async () => wallet().switchAccount(account.id));
    expect(await wallet().pinAttemptsRemaining()).toBe(5);
  }
}

async function check_proof_accepts_the_right_proof_and_refuses_a_wrong_one() {
  await mount();
  await restore();
  const accounts = await addAccounts();
  for (const account of accounts) {
    await act(async () => wallet().switchAccount(account.id));
    const epoch = wallet().writeEpoch;
    await act(async () => wallet().checkProof({ kind: 'pin', pin: PIN }));
    await act(async () => {
      await expect(wallet().checkProof({ kind: 'pin', pin: WRONG_PIN })).rejects.toMatchObject({
        code: 'PIN_REFUSED',
      });
    });
    expect(wallet().status).toBe('ready');
    expect(wallet().activeAccount?.id).toBe(account.id);
    expect(wallet().writeEpoch).toBe(epoch);
  }
  const index = await store.get(VAULT_INDEX_KEY);
  await act(async () => wallet().lockLocal());
  await act(async () => wallet().checkProof({ kind: 'pin', pin: PIN }));
  expect(wallet().status).toBe('locked');
  expect(wallet().wallet).toBeNull();
  expect(wallet().localState.locked).toBe(true);
  await expect(wallet().signMessage('Confirm account access')).rejects.toThrow(
    'requires a connected wallet'
  );
  await act(async () => {
    await expect(wallet().checkProof({ kind: 'passkey' })).rejects.toMatchObject({
      code: 'PASSKEY_MISSING',
    });
    await wallet().signOut();
    await wallet().checkProof({ kind: 'pin', pin: PIN });
  });
  expect(wallet().status).toBe('signed-out');
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(index);
  await unmount();
  await mount();
  await act(async () => wallet().checkProof({ kind: 'pin', pin: PIN }));
  expect(wallet().status).toBe('signed-out');
  expect(wallet().localState.locked).toBe(true);
}

async function device_passkey_support_answers_without_a_prompt() {
  await mount({ local: { store, browser: {}, now: () => now } });
  expect(await wallet().devicePasskeySupport()).toBe(false);
  expect(await store.get('device-key')).toBeUndefined();
  expect(await store.get('vault-device-lock')).toBeUndefined();
  await restore();
  for (const account of await addAccounts()) {
    await act(async () => wallet().switchAccount(account.id));
    const lock = await store.get('vault-device-lock');
    expect(await wallet().devicePasskeySupport()).toBe(false);
    expect(await store.get('vault-device-lock')).toEqual(lock);
    expect(wallet().localState.hasPasskey).toBe(false);
  }
}

async function local_sign_out_shows_welcome_and_keeps_the_device_accounts() {
  await mount();
  await restore();
  const accounts = await addAccounts();
  const index = await store.get(VAULT_INDEX_KEY);
  const lock = await store.get('vault-device-lock');
  await act(async () => wallet().signOut());
  expect(wallet().status).toBe('signed-out');
  expect(wallet().mode).toBeNull();
  expect(wallet().activeAccount).toBeNull();
  expect(wallet().hasLocalWallet).toBe(true);
  expect(wallet().accounts).toEqual(accounts);
  expect(custodyChoiceRepository.read()).toBeNull();
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(index);
  expect(await store.get('vault-device-lock')).toEqual(lock);
  await unmount();
  await mount();
  expect(wallet().status).toBe('signed-out');
  expect(wallet().accounts).toEqual(accounts);
  await act(async () => wallet().connectLocal());
  expect(wallet().status).toBe('locked');
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().status).toBe('ready');
  expect(wallet().activeAccount?.id).toBe(accounts.at(-1)?.id);
}

async function embedded_sign_out_and_cold_start_keep_the_device_wallet_available() {
  const props = await embeddedProps();
  await mount(props);
  await restore();
  const localAccount = wallet().activeAccount!;
  await act(async () => wallet().verifyEmailCode(EMAIL, EMAIL_CODE));
  expect(wallet().mode).toBe('embedded');
  expect(wallet().localState.activeId).toBeNull();
  await act(async () => wallet().signOut());
  expect(wallet().status).toBe('signed-out');
  expect(wallet().accounts).toContainEqual(localAccount);
  custodyChoiceRepository.write('embedded');
  await unmount();
  await mount(props);
  expect(wallet().status).toBe('signed-out');
  expect(wallet().hasLocalWallet).toBe(true);
  expect(wallet().accounts).toContainEqual(localAccount);
  await act(async () => wallet().connectLocal());
  expect(wallet().status).toBe('locked');
  expect(wallet().activeAccount?.id).toBe(localAccount.id);
  await act(async () => wallet().unlockLocalPin(PIN));
  expect(wallet().status).toBe('ready');
  expect(wallet().activeAccount?.id).toBe(localAccount.id);
}

async function abandoned_social_sign_in_preserves_the_device_choice() {
  const props = await embeddedProps();
  await mount(props);
  await restore();
  await act(async () => wallet().lockLocal());
  const account = wallet().activeAccount!;
  await act(async () => wallet().signInWithProvider('github'));
  expect(wallet().status).toBe('locked');
  expect(wallet().activeAccount?.id).toBe(account.id);
  expect(custodyChoiceRepository.read()).toBe('local');
  await unmount();
  await mount(props);
  expect(wallet().status).toBe('locked');
  expect(wallet().activeAccount?.id).toBe(account.id);
  expect(custodyChoiceRepository.read()).toBe('local');
}

async function embedded_pin_failures_publish_the_wait_and_proof_does_not_open_the_session() {
  const props = await embeddedProps();
  await mount(props);
  await act(async () => {
    await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
    await wallet().setEmbeddedLock(PIN);
  });
  expect(await wallet().storedPinLength()).toBe(6);
  await act(async () => wallet().lockEmbedded());
  const requestCount = gateway!.requests.length;
  await act(async () => wallet().checkProof({ kind: 'pin', pin: PIN }));
  expect(wallet().status).toBe('locked');
  expect(wallet().identity).toBeNull();
  expect(wallet().wallet).toBeNull();
  expect(gateway!.requests).toHaveLength(requestCount);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await act(async () => {
      await expect(wallet().unlockEmbeddedPin(WRONG_PIN)).rejects.toMatchObject({
        code: 'PIN_REFUSED',
      });
    });
    expect(await wallet().pinAttemptsRemaining()).toBe(5 - attempt);
  }
  expect(wallet().localState.waitSeconds).toBe(30);
  await act(async () => {
    await expect(wallet().unlockEmbeddedPin(PIN)).rejects.toMatchObject({ code: 'PIN_WAITING' });
  });
  now += 29_001;
  await act(async () => wallet().refreshLocalState());
  expect(wallet().localState.waitSeconds).toBe(1);
  now += 999;
  await act(async () => wallet().unlockEmbeddedPin(PIN));
  expect(wallet().status).toBe('ready');
  expect(wallet().mode).toBe('embedded');
  expect(wallet().localState.waitSeconds).toBe(0);
  expect(await wallet().pinAttemptsRemaining()).toBe(5);
}

test(
  stored_pin_length_reads_the_format_of_the_vault.name,
  stored_pin_length_reads_the_format_of_the_vault,
  15_000
);
test(
  pin_attempts_remaining_counts_down_and_resets_on_unlock.name,
  pin_attempts_remaining_counts_down_and_resets_on_unlock,
  15_000
);
test(
  check_proof_accepts_the_right_proof_and_refuses_a_wrong_one.name,
  check_proof_accepts_the_right_proof_and_refuses_a_wrong_one,
  15_000
);
test(
  device_passkey_support_answers_without_a_prompt.name,
  device_passkey_support_answers_without_a_prompt
);
test(
  local_sign_out_shows_welcome_and_keeps_the_device_accounts.name,
  local_sign_out_shows_welcome_and_keeps_the_device_accounts,
  15_000
);
test(
  embedded_sign_out_and_cold_start_keep_the_device_wallet_available.name,
  embedded_sign_out_and_cold_start_keep_the_device_wallet_available,
  15_000
);
test(
  abandoned_social_sign_in_preserves_the_device_choice.name,
  abandoned_social_sign_in_preserves_the_device_choice
);
test(
  embedded_pin_failures_publish_the_wait_and_proof_does_not_open_the_session.name,
  embedded_pin_failures_publish_the_wait_and_proof_does_not_open_the_session,
  15_000
);
