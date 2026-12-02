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
  createLocalWallet: vi.fn(async () => undefined),
  restoreLocalWallet: vi.fn(async () => undefined),
  importLocalKey: vi.fn(async () => undefined),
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
  container = document.createElement('div');
  document.body.appendChild(container);
  for (const fn of [wallet.createLocalWallet, wallet.restoreLocalWallet, wallet.importLocalKey]) {
    fn.mockReset();
    fn.mockResolvedValue(undefined);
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

describe('WalletSetup replace path', () => {
  it('states the replace, then waits for the loss tick before the provider gets confirmedLoss', async () => {
    wallet.importLocalKey
      .mockRejectedValueOnce(vaultError('WALLET_EXISTS'))
      .mockRejectedValueOnce(vaultError('REPLACEMENT_CONFIRMATION_REQUIRED'))
      .mockResolvedValueOnce(undefined);
    await mount('import');
    await act(async () =>
      type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
    );
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    expect(wallet.importLocalKey).toHaveBeenLastCalledWith(KEY, TEST_PIN, false, false);
    expect(document.body.textContent).toContain(W.replaceTitle);

    await click(buttonNamed(W.replaceAction));
    expect(wallet.importLocalKey).toHaveBeenLastCalledWith(KEY, TEST_PIN, true, false);
    expect(document.body.textContent).toContain(W.lossTitleKey);
    const replace = buttonNamed(W.replaceAction);
    expect(replace.disabled).toBe(true);
    await click(replace);
    expect(wallet.importLocalKey).toHaveBeenCalledTimes(2);

    const tick = document.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await click(tick);
    await click(buttonNamed(W.replaceAction));
    expect(wallet.importLocalKey).toHaveBeenLastCalledWith(KEY, TEST_PIN, true, true);
    expect(document.querySelector('[data-setup-step]')?.getAttribute('data-setup-step')).toBe(
      'done'
    );
  });

  it('asks before input and the first call when the host opens the flow to replace', async () => {
    await mount('import', { replace: true });
    expect(document.querySelector('[data-key-field]')).toBeNull();
    expect(wallet.importLocalKey).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(W.replaceTitle);
    await click(buttonNamed(W.replaceAction));
    await act(async () =>
      type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
    );
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    expect(wallet.importLocalKey).toHaveBeenLastCalledWith(KEY, TEST_PIN, true, false);
  });

  it('leaving the replace path changes nothing and returns to the choice', async () => {
    const onCancel = vi.fn();
    wallet.importLocalKey.mockRejectedValueOnce(vaultError('WALLET_EXISTS'));
    await mount('import', { onCancel });
    await act(async () =>
      type(document.querySelector('[data-key-field]') as HTMLInputElement, KEY)
    );
    await click(document.querySelector('[data-setup-main]') as Element);
    await click(document.querySelector('[data-test-set-pin]') as Element);
    await click(buttonNamed(W.keepWallet));
    expect(wallet.importLocalKey).toHaveBeenCalledTimes(1);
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
    expect(wallet.restoreLocalWallet).toHaveBeenLastCalledWith(
      phrase.join(' '),
      TEST_PIN,
      false,
      false
    );
    expect(document.querySelector('[data-setup-step]')?.getAttribute('data-setup-step')).toBe(
      'done'
    );
    expect(document.body.textContent).not.toContain(phrase.join(' '));
  });
});
