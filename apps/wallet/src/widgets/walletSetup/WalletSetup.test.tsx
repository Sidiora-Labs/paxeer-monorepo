// @vitest-environment jsdom
import { act, useCallback, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { generatePhrase } from '@/lib/wallet/v2/phrase';
import { ShellCoreContext, type ShellCore } from '@/widgets/shell/context';
import { setupHeld } from './hold';
import type { SetupFlow } from './types';
import { WalletSetup } from './WalletSetup';
import { WORDING as W } from './wording';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_PIN = '135790';

const addedAccount = { name: 'Account 2' };

const wallet = {
  localAvailable: true,
  hasLocalWallet: false,
  localState: {
    hasWallet: false,
    address: null,
    kind: null,
    hasPasskey: false,
    locked: true,
    waitSeconds: 0,
  },
  localIdleMinutes: 5,
  embeddedLock: null,
  embeddedAvailable: false,
  injected: [],
  busy: false,
  generateLocalPhrase: vi.fn(async (words: 12 | 24 = 12) => generatePhrase(words)),
  accounts: [],
  mode: null,
  addPhraseAccount: vi.fn(async () => addedAccount),
  addKeyAccount: vi.fn(async () => addedAccount),
  resetWithSecret: vi.fn(async () => addedAccount),
  addDerivedAccount: vi.fn(async () => addedAccount),
  switchAccount: vi.fn(async (): Promise<void> => undefined),
  connectLocal: vi.fn(async () => undefined),
  connectInjected: vi.fn(async () => '0x0'),
};

vi.mock('@/wallet/WalletProvider', () => ({ useWallet: () => wallet }));
vi.mock('@/components/nav/DesktopHeader', () => ({ DesktopHeader: () => null }));
vi.mock('@/components/nav/DesktopFooter', () => ({ DesktopFooter: () => null }));
vi.mock('@/widgets/lock', () => ({
  // Like the real flow, the double takes a refused write back to its entry (the promise rejects).
  SetPinFlow: (p: { onDone(pin: string): void | Promise<void> }) => (
    <button
      type="button"
      data-test-set-pin=""
      onClick={() => void Promise.resolve(p.onDone(TEST_PIN)).catch(() => undefined)}
    >
      set pin
    </button>
  ),
  PasskeyOptIn: (p: { onSkip(): void }) => (
    <button type="button" data-test-skip-passkey="" onClick={p.onSkip}>
      skip
    </button>
  ),
  PinEntry: () => null,
}));

function vaultError(code: string) {
  return Object.assign(new Error(code), { code });
}

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  wallet.hasLocalWallet = false;
  wallet.switchAccount.mockReset();
  wallet.switchAccount.mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
  for (const fn of [wallet.addPhraseAccount, wallet.addKeyAccount, wallet.resetWithSecret]) {
    fn.mockReset();
    fn.mockResolvedValue(addedAccount);
  }
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(
  flow: SetupFlow,
  props: { replace?: boolean; onDone?: () => void; onCancel?: () => void } = {}
) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <KonstaRoot>
        <WalletSetup
          flow={flow}
          host="first-run"
          replace={props.replace}
          onDone={props.onDone ?? (() => undefined)}
          onCancel={props.onCancel ?? (() => undefined)}
        />
      </KonstaRoot>
    );
  });
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonNamed(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (button) =>
      button.textContent?.trim().startsWith(text) || button.getAttribute('aria-label') === text
  );
  if (!found) throw new Error(`no button named ${text}`);
  return found;
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
}

const KEY = 'cd'.repeat(32);

describe('WalletSetup existing account', () => {
  it.each(['restore', 'import'] as const)(
    '%s holds setup until the account switch completes',
    async (flow) => {
      wallet.hasLocalWallet = true;
      const onDone = vi.fn();
      const accountId = 'existing';
      const add = flow === 'restore' ? wallet.addPhraseAccount : wallet.addKeyAccount;
      add.mockRejectedValueOnce(Object.assign(vaultError('ACCOUNT_EXISTS'), { accountId }));
      let finishSwitch!: () => void;
      wallet.switchAccount.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = resolve;
          })
      );
      await mount(flow, { onDone });
      if (flow === 'restore') {
        const words = generatePhrase(12).split(' ');
        const fields = document.querySelectorAll<HTMLInputElement>('[data-word-field]');
        for (const [index, word] of words.entries())
          await act(async () => type(fields[index], word));
      } else {
        await act(async () =>
          type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
        );
      }
      await click(document.querySelector('[data-setup-main]') as Element);
      await click(buttonNamed(W.switchToAccount));
      expect(wallet.switchAccount).toHaveBeenCalledWith(`local:${accountId}`);
      expect(document.querySelector('[data-wallet-setup]')).not.toBeNull();
      expect(setupHeld()).toBe('first-run');
      expect(onDone).not.toHaveBeenCalled();
      expect(buttonNamed(W.switchToAccount).disabled).toBe(true);
      expect(wallet.resetWithSecret).not.toHaveBeenCalled();

      await act(async () => finishSwitch());
      expect(document.querySelector('[data-wallet-setup]')).toBeNull();
      expect(setupHeld()).toBeNull();
      expect(onDone).toHaveBeenCalledTimes(1);
    }
  );
});

describe('WalletSetup replace path', () => {
  it('states the replace, then waits for the loss tick before resetting', async () => {
    wallet.resetWithSecret.mockRejectedValueOnce(
      vaultError('REPLACEMENT_CONFIRMATION_REQUIRED')
    );
    await mount('import', { replace: true });
    expect(document.body.textContent).toContain(W.replaceTitle);
    expect(wallet.resetWithSecret).not.toHaveBeenCalled();
    await click(buttonNamed(W.replaceAction));
    await act(async () =>
      type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
    );
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    expect(wallet.resetWithSecret).toHaveBeenLastCalledWith(
      { privateKey: KEY },
      TEST_PIN,
      false
    );
    expect(document.body.textContent).toContain(W.lossTitleKey);
    const replace = buttonNamed(W.replaceAction);
    expect(replace.disabled).toBe(true);
    await click(replace);
    expect(wallet.resetWithSecret).toHaveBeenCalledTimes(1);
    await click(document.querySelector('input[type="checkbox"]') as Element);
    await click(buttonNamed(W.replaceAction));
    expect(wallet.resetWithSecret).toHaveBeenLastCalledWith(
      { privateKey: KEY },
      TEST_PIN,
      true
    );
    expect(wallet.addKeyAccount).not.toHaveBeenCalled();
    expect(document.querySelector('[data-setup-step]')?.getAttribute('data-setup-step')).toBe(
      'done'
    );
  });

  it('never offers replacement when an ordinary add finds an existing wallet', async () => {
    wallet.addKeyAccount.mockRejectedValueOnce(vaultError('WALLET_EXISTS'));
    await mount('import');
    await act(async () =>
      type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
    );
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    expect(wallet.addKeyAccount).toHaveBeenLastCalledWith(KEY, TEST_PIN);
    expect(wallet.resetWithSecret).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(W.errorExistsTitle);
    expect(document.body.textContent).not.toContain(W.replaceTitle);
  });

  it('leaving the replace path changes nothing and returns to the choice', async () => {
    const onCancel = vi.fn();
    await mount('import', { replace: true, onCancel });
    await click(buttonNamed(W.keepWallet));
    expect(wallet.resetWithSecret).not.toHaveBeenCalled();
    expect(wallet.addKeyAccount).not.toHaveBeenCalled();
    expect(document.querySelector('[data-setup-step]')).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain(W.errorExistsTitle);
    expect(setupHeld()).toBeNull();
  });
});

describe('WalletSetup leaving and unmount', () => {
  it('asks before discarding typed words; Discard cancels the flow', async () => {
    const onCancel = vi.fn();
    await mount('restore', { onCancel });
    const fields = document.querySelectorAll<HTMLInputElement>('[data-word-field]');
    await act(async () => type(fields[0], 'abandon'));
    await click(buttonNamed(W.back));
    expect(onCancel).not.toHaveBeenCalled();
    await click(buttonNamed(W.discard));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('leaves at once when nothing was entered', async () => {
    const onCancel = vi.fn();
    await mount('import', { onCancel });
    await click(buttonNamed(W.back));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('holds the shell once although the shell value changes with every hold', async () => {
    let taken = 0;
    let released = 0;
    function Host() {
      const [holds, setHolds] = useState<string[]>([]);
      const hold = useCallback((reason: string) => {
        taken += 1;
        setHolds((prev) => [...prev, reason]);
        return () => {
          released += 1;
          setHolds((prev) => prev.filter((held) => held !== reason));
        };
      }, []);
      // A new value with every hold, as the shell's own provider gives.
      const value = useMemo(() => ({ hold, holds }) as unknown as ShellCore, [hold, holds]);
      return (
        <ShellCoreContext.Provider value={value}>
          <WalletSetup
            flow="import"
            host="shell"
            onDone={() => undefined}
            onCancel={() => undefined}
          />
        </ShellCoreContext.Provider>
      );
    }
    await act(async () => {
      root = createRoot(container);
      root.render(
        <KonstaRoot>
          <Host />
        </KonstaRoot>
      );
    });
    expect(taken).toBe(1);
    expect(released).toBe(0);
    await act(async () => root?.unmount());
    root = null;
    expect(released).toBe(1);
  });

  it('keeps no secret in the page or the hold after unmount', async () => {
    const phrase = generatePhrase(12).split(' ');
    await mount('restore');
    expect(setupHeld()).toBe('first-run');
    const fields = document.querySelectorAll<HTMLInputElement>('[data-word-field]');
    for (let i = 0; i < 12; i += 1) await act(async () => type(fields[i], phrase[i]));
    expect(fields[3].value).toBe(phrase[3]);
    await act(async () => root?.unmount());
    root = null;
    expect(setupHeld()).toBeNull();
    for (const word of phrase) expect(document.body.innerHTML).not.toContain(`value="${word}"`);
    expect(document.querySelectorAll('[data-word-field]')).toHaveLength(0);
  });

  it('drops the phrase from the page after the wallet is written', async () => {
    await mount('restore');
    const phrase = generatePhrase(12).split(' ');
    const fields = document.querySelectorAll<HTMLInputElement>('[data-word-field]');
    for (let i = 0; i < 12; i += 1) await act(async () => type(fields[i], phrase[i]));
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    expect(wallet.addPhraseAccount).toHaveBeenLastCalledWith(
      { phrase: phrase.join(' ') },
      TEST_PIN
    );
    expect(document.querySelector('[data-setup-step]')?.getAttribute('data-setup-step')).toBe(
      'done'
    );
    expect(document.body.textContent).not.toContain(phrase.join(' '));
  });
});
