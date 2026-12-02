import { createRequire } from 'node:module';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { verifyMessage } from 'ethers';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { WalletProvider, useWallet, type WalletContextValue } from './WalletProvider';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string }) => { window: Window };
};

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const SINGLE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const globals = ['window', 'document', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT'] as const;
let descriptors: Array<PropertyDescriptor | undefined>;
let dom: InstanceType<typeof JSDOM>;
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let environment: LocalWalletEnvironment;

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
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://wallet.example' });
  descriptors = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  const values = [dom.window, dom.window.document, dom.window.localStorage, true];
  globals.forEach((key, index) => {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: values[index],
    });
  });
  root = null;
  current = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  environment = { store: createMemoryStore() };
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  current = null;
  container.remove();
  dom.window.close();
  globals.forEach((key, index) => {
    const descriptor = descriptors[index];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  });
});

async function provider_hands_replace_and_confirmation_of_an_import_to_the_vault() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        config={null}
        identity={null}
        eventTarget={new EventTarget()}
        local={environment}
        confirm={() => true}
      >
        <Probe />
      </WalletProvider>
    );
  });
  await act(async () => {
    await wallet().restoreLocalWallet(PHRASE, PIN);
  });
  expect(wallet().address).toBe(ADDRESS);
  expect(wallet().status).toBe('ready');
  const before = await environment.store!.get('vault-wallet');
  await act(async () => {
    await expect(wallet().importLocalKey(SINGLE_KEY, PIN)).rejects.toMatchObject({
      code: 'WALLET_EXISTS',
    });
  });
  expect(wallet().address).toBe(ADDRESS);
  expect(await environment.store!.get('vault-wallet')).toEqual(before);
  await act(async () => {
    await expect(wallet().importLocalKey(SINGLE_KEY, PIN, true)).rejects.toMatchObject({
      code: 'REPLACEMENT_CONFIRMATION_REQUIRED',
    });
  });
  expect(wallet().address).toBe(ADDRESS);
  expect(await environment.store!.get('vault-wallet')).toEqual(before);
  await act(async () => {
    await wallet().importLocalKey(SINGLE_KEY, PIN, true, true);
  });
  expect(wallet().address).toBe(SINGLE_ADDRESS);
  expect(wallet().mode).toBe('local');
  expect(wallet().status).toBe('ready');
  expect(await wallet().wallet?.accounts()).toEqual([SINGLE_ADDRESS]);
  expect(wallet().localState).toMatchObject({
    address: SINGLE_ADDRESS,
    kind: 'single-key',
    locked: false,
  });
  const message = 'Approve the imported device account';
  expect(verifyMessage(message, await wallet().signMessage(message))).toBe(SINGLE_ADDRESS);
}

test(
  provider_hands_replace_and_confirmation_of_an_import_to_the_vault.name,
  provider_hands_replace_and_confirmation_of_an_import_to_the_vault
);
