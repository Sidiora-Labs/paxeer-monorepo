// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { ProofHost, resetProofForTests } from '@/widgets/lock/proof';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { FrameContext, type ShellCore } from '@/widgets/shell/context';
import { useShellCore } from '@/widgets/shell/useShell';
import { AccountsSheet } from './AccountsSheet';
import { AddAccount } from './AddAccount';

const PHRASE = `${'test '.repeat(11)}junk`;
const PIN = '593827';
let wallet: WalletContextValue;
let core: ShellCore;
let view: Mounted | null;
let client: QueryClient;
let store: WalletStore;
let publishedIds: (string | undefined)[];

function Harness() {
  const value = useWallet();
  const shell = useShellCore();
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    wallet = value;
    core = shell;
    publishedIds.push(value.activeAccount?.id);
  });
  const stack = shell.location.sheets.at(-1);
  const frame = stack?.at(-1);
  return (
    <>
      {frame && stack && (
        <FrameContext.Provider
          value={{
            id: frame.id,
            kind: stack.length === 1 ? 'sheet-root' : 'sheet-page',
            isTop: true,
            sheetId: stack[0].id,
            route: frame.route,
            scrollRef,
          }}
        >
          {frame.route.name === 'accounts' && frame.route.page === 'add' ? (
            <AddAccount />
          ) : (
            <AccountsSheet />
          )}
        </FrameContext.Provider>
      )}
      <ProofHost />
    </>
  );
}

async function start(phrase = true) {
  view = await mount(
    <QueryClientProvider client={client}>
      <LocaleProvider>
        <WalletProvider config={null} identity={null} local={{ store }}>
          <ShellProvider interface="phone" config={{ hasRoute: () => true, hasPage: () => true }}>
            <Harness />
          </ShellProvider>
        </WalletProvider>
      </LocaleProvider>
    </QueryClientProvider>
  );
  await view.until(() => wallet.status === 'signed-out');
  await act(async () => {
    if (phrase) await wallet.addPhraseAccount({ phrase: PHRASE }, PIN);
    else await wallet.addKeyAccount(`${'0'.repeat(63)}1`, PIN);
  });
  await act(async () => core.openSheet({ name: 'accounts' }));
  await view.until(() => Boolean(view?.query('[data-accounts-sheet]')));
}

function button(text: string) {
  const found = view!
    .all<HTMLButtonElement>('button')
    .find((entry) => entry.textContent?.trim() === text);
  expect(found, text).toBeDefined();
  return found!;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=portfolio');
  document.documentElement.dataset.interface = 'phone';
  onlineManager.setOnline(false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  store = createMemoryStore();
  view = null;
  publishedIds = [];
  resetProofForTests();
});

afterEach(async () => {
  await view?.unmount();
  client.clear();
  onlineManager.setOnline(true);
  resetProofForTests();
  document.documentElement.removeAttribute('data-interface');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('one tap lists Account 2, keeps the sheet open and never publishes another active account', async () => {
  await start();
  const original = wallet.activeAccount!;
  publishedIds = [];
  await click('New account');
  await view!.until(() => wallet.accounts.length === 2 && !wallet.busy);
  expect(wallet.accounts[1]).toMatchObject({
    name: 'Account 2',
    path: "m/44'/60'/0'/0/1",
    address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  });
  expect(view!.all('[data-account-row]')).toHaveLength(2);
  expect(view!.text('[data-accounts-sheet]')).toContain('Account 2');
  expect(core.location.sheets.at(-1)?.at(-1)?.route).toEqual({ name: 'accounts' });
  expect(wallet.activeAccount?.id).toBe(original.id);
  expect(wallet.localState.activeId).toBe(original.id.slice(6));
  expect(new Set(publishedIds)).toEqual(new Set([original.id]));
});

test('derives from the active phrase and falls back to the first phrase for an imported key', async () => {
  await start();
  const first = wallet.activeAccount!;
  await act(async () => {
    await wallet.addPhraseAccount({ phrase: `${'abandon '.repeat(11)}about` });
  });
  const second = wallet.activeAccount!;
  await click('New account');
  await view!.until(() => wallet.accounts.length === 3 && !wallet.busy);
  expect(wallet.accounts[2].secretId).toBe(second.secretId);
  expect(wallet.activeAccount?.id).toBe(second.id);
  await act(async () => {
    await wallet.addKeyAccount(`${'0'.repeat(63)}1`);
  });
  const imported = wallet.activeAccount!;
  await click('New account');
  await view!.until(() => wallet.accounts.length === 5 && !wallet.busy);
  expect(wallet.accounts[4].secretId).toBe(first.secretId);
  expect(wallet.activeAccount?.id).toBe(imported.id);
});

test('a failed derivation shows an inline error and can be retried', async () => {
  await start();
  const original = wallet.activeAccount!;
  vi.spyOn(store, 'write').mockRejectedValueOnce(new Error('Storage unavailable'));
  await click('New account');
  await view!.until(() =>
    view!.container.textContent!.includes('Could not add an account. Try again.')
  );
  expect(wallet.accounts).toHaveLength(1);
  expect(wallet.activeAccount?.id).toBe(original.id);
  expect(view!.query('[data-accounts-sheet]')).not.toBeNull();
  await click('New account');
  await view!.until(() => wallet.accounts.length === 2 && !wallet.busy);
  expect(view!.container.textContent).not.toContain('Could not add an account. Try again.');
});

test('shows loading and prevents duplicate taps while deriving', async () => {
  await start();
  const write = store.write.bind(store);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(store, 'write').mockImplementationOnce(async (...args) => {
    await pending;
    return write(...args);
  });
  await click('New account');
  expect(button('New account').disabled).toBe(true);
  expect(button('New account').getAttribute('aria-busy')).toBe('true');
  await click('New account');
  await act(async () => release());
  await view!.until(() => wallet.accounts.length === 2 && !wallet.busy);
  expect(button('New account').disabled).toBe(false);
});

test('a locked wallet asks for its PIN before adding the account', async () => {
  await start();
  const original = wallet.activeAccount!;
  await act(async () => wallet.lockLocal());
  await click('New account');
  await view!.until(() =>
    Boolean(document.querySelector('[data-view="proof"] [data-part="pin-field"]'))
  );
  expect(wallet.accounts).toHaveLength(1);
  expect(wallet.localState.locked).toBe(true);
  for (const digit of PIN) {
    await act(async () => {
      document
        .querySelector('[data-view="proof"] [data-part="pin-field"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: digit, bubbles: true }));
    });
  }
  await view!.until(() => wallet.accounts.length === 2 && !wallet.busy);
  expect(wallet.activeAccount?.id).toBe(original.id);
  expect(wallet.localState.locked).toBe(false);
  expect(view!.query('[data-accounts-sheet]')).not.toBeNull();
});

test('Add account still opens the full page and deriving there returns to the list', async () => {
  await start();
  const original = wallet.activeAccount!;
  await click('Add account');
  expect(view!.query('[data-view="add-or-connect"]')).not.toBeNull();
  await click(`New account from ${original.name}`);
  await view!.until(() => Boolean(view!.query('[data-accounts-sheet]')));
  expect(view!.all('[data-account-row]')).toHaveLength(2);
  expect(wallet.activeAccount?.id).toBe(original.id);
  expect(core.location.sheets.at(-1)).toHaveLength(1);
});

test('a wallet with only an imported key offers Add account without New account', async () => {
  await start(false);
  expect(view!.container.textContent).not.toContain('New account');
  expect(button('Add account').disabled).toBe(false);
});
