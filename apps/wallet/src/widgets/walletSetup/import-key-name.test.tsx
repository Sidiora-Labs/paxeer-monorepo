// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { IMPORT_KEY_NAME_MESSAGES } from '@/lib/locale/import-key-name-messages';
import { useSetupProvider, type SetupProvider } from './provider';
import { WalletSetup } from './WalletSetup';
import { WORDING as W } from './wording';

const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const PIN = '593827';
const account = { id: 'local:trading', name: 'Imported key 1' };
const wallet = {
  localAvailable: true,
  hasLocalWallet: true,
  localState: { hasWallet: true, locked: false },
  localIdleMinutes: 15,
  embeddedLock: null,
  embeddedAvailable: false,
  injected: [],
  busy: false,
  accounts: [],
  mode: 'local',
  addKeyAccount: vi.fn(async (_key: string, _pin?: string, name?: string) => ({
    ...account,
    name: name ?? account.name,
  })),
  resetWithSecret: vi.fn(async () => account),
  renameAccount: vi.fn(async (_id: string, _name: string) => undefined),
};

vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => wallet }));
vi.mock('@/components/nav/DesktopHeader', () => ({ DesktopHeader: () => null }));
vi.mock('@/components/nav/DesktopFooter', () => ({ DesktopFooter: () => null }));
vi.mock('@/lib/wallet/v2/passkey', () => ({ isPasskeySupported: async () => false }));

let root: Root;
let container: HTMLDivElement;
let provider: SetupProvider;

function Probe() {
  provider = useSetupProvider();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function mountProvider() {
  await act(async () => root.render(<Probe />));
}

async function mountFlow() {
  await act(async () => {
    root.render(
      <KonstaRoot>
        <WalletSetup
          flow="import"
          host="first-run"
          onDone={() => undefined}
          onCancel={() => undefined}
        />
      </KonstaRoot>
    );
  });
}

function field(label: string): HTMLInputElement {
  const found = [...container.querySelectorAll('label')].find((item) => item.textContent === label);
  const input = found && document.getElementById(found.htmlFor);
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing field ${label}`);
  return input;
}

async function input(target: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function submit(): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>('[data-setup-main]')!;
}

describe('private-key account name', () => {
  it('passes the trimmed name and PIN to addKeyAccount', async () => {
    await mountProvider();
    await expect(provider.importKey(KEY, PIN, false, false, '  Trading  ')).resolves.toMatchObject({
      name: 'Trading',
    });
    expect(wallet.addKeyAccount).toHaveBeenCalledWith(KEY, PIN, 'Trading');
    expect(wallet.resetWithSecret).not.toHaveBeenCalled();
    expect(wallet.renameAccount).not.toHaveBeenCalled();
  });

  it('waits for resetWithSecret before renaming the returned account', async () => {
    await mountProvider();
    let finish!: (value: typeof account) => void;
    wallet.resetWithSecret.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const imported = provider.importKey(KEY, PIN, true, true, ' Trading ');
    expect(wallet.resetWithSecret).toHaveBeenCalledWith({ privateKey: KEY }, PIN, true);
    expect(wallet.renameAccount).not.toHaveBeenCalled();
    finish(account);
    await expect(imported).resolves.toMatchObject({ id: account.id, name: 'Trading' });
    expect(wallet.renameAccount).toHaveBeenCalledWith(account.id, 'Trading');
    expect(wallet.addKeyAccount).not.toHaveBeenCalled();
  });

  it.each(['', '   ', undefined])(
    'keeps the automatic label for a blank name (%s)',
    async (name) => {
      await mountProvider();
      await expect(provider.importKey(KEY, undefined, false, false, name)).resolves.toMatchObject({
        name: account.name,
      });
      expect(wallet.addKeyAccount).toHaveBeenCalledTimes(1);
      expect(wallet.addKeyAccount.mock.calls[0][2]).toBeUndefined();
      await expect(provider.importKey(KEY, PIN, true, true, name)).resolves.toEqual(account);
      expect(wallet.renameAccount).not.toHaveBeenCalled();
    }
  );

  it('does not rename after a refused replacement', async () => {
    await mountProvider();
    wallet.resetWithSecret.mockRejectedValueOnce(new Error('Replacement refused'));
    await expect(provider.importKey(KEY, PIN, true, false, 'Trading')).rejects.toThrow(
      'Replacement refused'
    );
    expect(wallet.renameAccount).not.toHaveBeenCalled();
  });

  it('keeps the name visible, focuses the key on Enter, and imports it through the flow', async () => {
    await mountFlow();
    const name = field('Account name (optional)');
    const key = field(W.keyLabel);
    expect(name.type).toBe('text');
    expect(name.maxLength).toBe(32);
    expect(name.autocomplete).toBe('off');
    expect(name.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await input(name, '  Trading  ');
    expect(submit().disabled).toBe(true);
    await act(async () => {
      name.focus();
      name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(document.activeElement).toBe(key);
    expect(name.value).toBe('Trading');
    expect(wallet.addKeyAccount).not.toHaveBeenCalled();
    await input(key, KEY);
    expect(submit().disabled).toBe(false);
    await act(async () => submit().click());
    expect(wallet.addKeyAccount).toHaveBeenCalledWith(KEY, undefined, 'Trading');
    expect(container.textContent).toContain(W.accountAdded('Trading'));
    expect(container.querySelector('input')).toBeNull();
  });

  it('allows an unnamed valid key and refuses an invalid key even with a name', async () => {
    await mountFlow();
    await input(field('Account name (optional)'), 'Trading');
    await input(field(W.keyLabel), 'invalid');
    await act(async () => submit().click());
    expect(wallet.addKeyAccount).not.toHaveBeenCalled();
    expect(container.textContent).toContain(W.keyInvalid);
    await input(field('Account name (optional)'), '');
    await input(field(W.keyLabel), KEY);
    await act(async () => submit().click());
    expect(wallet.addKeyAccount.mock.calls[0][2]).toBeUndefined();
    expect(container.textContent).toContain(W.accountAdded(account.name));
  });

  it('offers the field label in every interface language', () => {
    expect(Object.keys(IMPORT_KEY_NAME_MESSAGES).sort()).toEqual([
      'ar',
      'de',
      'en',
      'es',
      'fr',
      'hi',
      'it',
      'ja',
      'ko',
      'pt',
    ]);
    for (const messages of Object.values(IMPORT_KEY_NAME_MESSAGES)) {
      expect(messages.accountName.trim().length).toBeGreaterThan(0);
    }
  });
});
