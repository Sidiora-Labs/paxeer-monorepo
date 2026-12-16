// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount as mountTree, type Mounted } from '@/account/test/render';
import type { VaultProof } from '@/lib/wallet/v2/vault';

const h = vi.hoisted(() => ({
  deps: null as unknown as Record<string, unknown>,
  support: null as unknown as () => Promise<boolean>,
}));

vi.mock('./deps', () => ({
  useSecurityDeps: () => h.deps,
  useSecurityHeader: () => undefined,
}));

vi.mock('./provider-gaps', async (original) => {
  const actual = await original<typeof import('./provider-gaps')>();
  return { ...actual, devicePasskeySupport: () => h.support() };
});

vi.mock('@/widgets/lock', () => ({
  SetPinFlow: (p: { onDone(pin: string): void; onCancel?(): void }) => (
    <div>
      <button type="button" data-test="pin-done" onClick={() => void p.onDone('246810')}>
        set
      </button>
      <button type="button" data-test="pin-cancel" onClick={() => p.onCancel?.()}>
        cancel
      </button>
    </div>
  ),
  writeSixDigitPinMarker: vi.fn(),
  clearSixDigitPinMarker: vi.fn(),
}));

vi.mock('@/widgets/shell/ShellPinnedActions', () => ({
  ShellPinnedActions: (p: { children: unknown }) => (
    <div data-test="pinned">{p.children as never}</div>
  ),
}));

import { ProviderGapError } from './provider-gaps';
import { useSecretReveal, REVEAL_MS } from './useSecretReveal';
import { SecretPage } from './SecretPage';
import { ChangePinPage } from './ChangePinPage';
import { RemoveWalletFlow } from './RemoveWalletFlow';
import { SecurityPage } from './SecurityPage';
import { DeviceLockPage } from './DeviceLockPage';
import { AutoLockPage, IDLE_CHOICES } from './AutoLockPage';
import { localIdleRepository } from '@/platform/storage/repositories';
import { W } from './wording';

function mount(node: ReactNode) {
  return mountTree(<LocaleProvider>{node}</LocaleProvider>);
}

const PROOF: VaultProof = { kind: 'passkey' };

type Fn = ReturnType<typeof vi.fn>;

function makeDeps(
  over: {
    proof?: VaultProof | null;
    mode?: string;
    kind?: string;
    lock?: boolean;
    iface?: string;
  } = {}
) {
  const proofResult = over.proof === undefined ? PROOF : over.proof;
  const wallet = {
    mode: over.mode ?? 'local',
    hasLocalWallet: true,
    identity: null,
    localState: {
      hasWallet: true,
      address: undefined,
      kind: over.kind ?? 'phrase',
      hasPasskey: false,
      locked: false,
      waitSeconds: 0,
    },
    localIdleMinutes: 5,
    embeddedLock: over.lock ? { address: 'x', keys: [] } : null,
    lockLocal: vi.fn(),
    setLocalIdleMinutes: vi.fn(),
    changeLocalPin: vi.fn(async () => undefined),
    addLocalPasskey: vi.fn(async () => undefined),
    removeLocalPasskey: vi.fn(async () => undefined),
    showLocalPhrase: vi.fn(async (_p: VaultProof, view: (s: string) => unknown) =>
      view('alpha beta gamma')
    ),
    showLocalKey: vi.fn(async (_p: VaultProof, view: (s: string) => unknown) => view('test-key')),
    removeLocalWallet: vi.fn(async () => undefined),
    setEmbeddedLock: vi.fn(async () => undefined),
    removeEmbeddedLock: vi.fn(async () => undefined),
    lockEmbedded: vi.fn(),
  };
  const shell = {
    interface: over.iface ?? 'phone',
    pop: vi.fn(),
    popToRoot: vi.fn(),
    closeSheet: vi.fn(),
    pushSheetPage: vi.fn(),
    toast: vi.fn(() => ({ id: 't', dismiss() {} })),
    hold: vi.fn(() => () => undefined),
  };
  const proof = vi.fn(async () => proofResult);
  h.deps = { wallet, shell, proof };
  return { wallet, shell, proof };
}

let view: Mounted | null = null;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function bodyButton(text: string): HTMLButtonElement {
  const button = Array.from(document.body.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text
  );
  if (!button) throw new Error(`no button ${text}`);
  return button as HTMLButtonElement;
}

function dangerButton(): HTMLButtonElement {
  const button = document.body.querySelector<HTMLButtonElement>('button[data-variant="danger"]');
  if (!button) throw new Error('no danger button');
  return button;
}

async function press(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

beforeEach(() => {
  h.support = async () => true;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('useSecretReveal', () => {
  function Probe({ value }: { value: string }) {
    const s = useSecretReveal<string>();
    return (
      <div>
        <span data-test="value">{s.value ?? 'covered'}</span>
        <button type="button" data-test="reveal" onClick={() => s.reveal(value)} />
      </div>
    );
  }

  test('hides again after 60 s', async () => {
    vi.useFakeTimers();
    view = await mount(<Probe value="secret-a" />);
    await view.click('[data-test="reveal"]');
    expect(view.text('[data-test="value"]')).toBe('secret-a');
    await act(async () => {
      vi.advanceTimersByTime(REVEAL_MS - 1);
    });
    expect(view.text('[data-test="value"]')).toBe('secret-a');
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(view.text('[data-test="value"]')).toBe('covered');
  });

  test('hides on blur and when the page turns hidden', async () => {
    view = await mount(<Probe value="secret-b" />);
    await view.click('[data-test="reveal"]');
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(view.text('[data-test="value"]')).toBe('covered');

    await view.click('[data-test="reveal"]');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(view.text('[data-test="value"]')).toBe('covered');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });
});

describe('SecretPage', () => {
  test('opens covered and reads nothing before Reveal', async () => {
    const d = makeDeps();
    view = await mount(<SecretPage kind="phrase" />);
    expect(view.query('[data-secret-state="covered"]')).not.toBeNull();
    expect(view.query('[data-security-warning]')).not.toBeNull();
    expect(d.wallet.showLocalPhrase).not.toHaveBeenCalled();
    expect(d.proof).not.toHaveBeenCalled();
  });

  test('a cancelled proof reveals nothing', async () => {
    const d = makeDeps({ proof: null });
    view = await mount(<SecretPage kind="phrase" />);
    await press(view.query('[data-ui="reveal"]')!);
    expect(d.proof).toHaveBeenCalledWith('reveal-phrase');
    expect(d.wallet.showLocalPhrase).not.toHaveBeenCalled();
    expect(view.query('[data-secret-state="covered"]')).not.toBeNull();
  });

  test('Reveal asks the proof, shows the phrase, and blur hides it again', async () => {
    const d = makeDeps();
    view = await mount(<SecretPage kind="phrase" />);
    await press(view.query('[data-ui="reveal"]')!);
    expect(d.wallet.showLocalPhrase).toHaveBeenCalledWith(PROOF, expect.any(Function));
    expect(view.query('[data-secret-state="revealed"]')).not.toBeNull();
    expect(view.text('[data-ui="phrase-grid"]')).toContain('alpha');
    expect(view.text('[data-ui="phrase-grid"]')).toContain('gamma');
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(view.query('[data-secret-state="covered"]')).not.toBeNull();
    expect(view.query('[data-ui="phrase-grid"]')).not.toBeNull();
    expect(view.text('[data-ui="phrase-grid"]')).not.toContain('alpha');
    expect(document.body.textContent).not.toContain('gamma');
  });

  test('the key page asks its own proof and hides on leave', async () => {
    const d = makeDeps({ kind: 'single-key' });
    view = await mount(<SecretPage kind="key" />);
    await press(view.query('[data-ui="reveal"]')!);
    expect(d.proof).toHaveBeenCalledWith('reveal-key');
    expect(view.container.textContent).toContain('test-key');
    await view.unmount();
    view = null;
    expect(document.body.textContent).not.toContain('test-key');
  });

  test('a refused PIN re-opens the proof with that error, then reveals', async () => {
    const d = makeDeps();
    const refused = Object.assign(new Error('refused'), { code: 'PIN_REFUSED' });
    d.wallet.showLocalPhrase.mockRejectedValueOnce(refused);
    view = await mount(<SecretPage kind="phrase" />);
    await press(view.query('[data-ui="reveal"]')!);
    await flush();
    expect(d.proof).toHaveBeenNthCalledWith(2, 'reveal-phrase', { previousError: refused });
    expect(d.shell.toast).not.toHaveBeenCalled();
    expect(view.query('[data-secret-state="revealed"]')).not.toBeNull();
  });

  test('a phrase page of a key wallet shows the unavailable state', async () => {
    makeDeps({ kind: 'single-key' });
    view = await mount(<SecretPage kind="phrase" />);
    expect(view.query('[data-security-state="unavailable"]')).not.toBeNull();
  });
});

describe('ChangePinPage', () => {
  test('a cancelled proof changes nothing and leaves', async () => {
    const d = makeDeps({ proof: null });
    view = await mount(<ChangePinPage />);
    await flush();
    expect(d.proof).toHaveBeenCalledWith('change-pin');
    expect(d.shell.pop).toHaveBeenCalled();
    expect(view.query('[data-test="pin-done"]')).toBeNull();
    expect(d.wallet.changeLocalPin).not.toHaveBeenCalled();
  });

  test('proof, then the new PIN, then changeLocalPin, a toast and back', async () => {
    const d = makeDeps();
    view = await mount(<ChangePinPage />);
    await flush();
    expect(d.wallet.changeLocalPin).not.toHaveBeenCalled();
    await press(view.query('[data-test="pin-done"]')!);
    expect(d.wallet.changeLocalPin).toHaveBeenCalledWith(PROOF, '246810');
    expect((d.shell.toast as Fn).mock.calls[0][0]).toMatchObject({ title: W.toastPinChanged });
    expect(d.shell.pop).toHaveBeenCalledTimes(1);
  });
});

describe('RemoveWalletFlow', () => {
  async function toConfirm(d: ReturnType<typeof makeDeps>) {
    view = await mount(<RemoveWalletFlow open onClose={() => undefined} />);
    await press(bodyButton(W.removeWallet));
    await flush();
    const box = document.body.querySelector<HTMLInputElement>(
      '[data-remove-wallet] input[type="checkbox"]'
    );
    expect(box).not.toBeNull();
    await press(box!);
    return d;
  }

  test('a cancelled proof removes nothing', async () => {
    const d = await toConfirm(makeDeps({ proof: null }));
    await press(dangerButton());
    expect(d.proof).toHaveBeenCalledWith('remove-wallet');
    expect(d.wallet.removeLocalWallet).not.toHaveBeenCalled();
    expect(d.shell.closeSheet).not.toHaveBeenCalled();
  });

  test('sheet, alert with the backup tick, proof, removeLocalWallet, then the root', async () => {
    const d = await toConfirm(makeDeps());
    await press(dangerButton());
    expect(d.wallet.removeLocalWallet).toHaveBeenCalledWith(PROOF);
    expect((d.shell.toast as Fn).mock.calls[0][0]).toMatchObject({ title: W.toastRemoved });
    expect(d.shell.closeSheet).toHaveBeenCalledWith({ all: true });
  });

  test('nothing is asked before the backup tick', async () => {
    const d = makeDeps();
    view = await mount(<RemoveWalletFlow open onClose={() => undefined} />);
    await press(bodyButton(W.removeWallet));
    await press(dangerButton());
    expect(d.proof).not.toHaveBeenCalled();
  });
});

describe('RemoveWalletFlow on the desktop', () => {
  test('the alertdialog does nothing before the tick, then proof and removeLocalWallet', async () => {
    const d = makeDeps({ iface: 'desktop' });
    view = await mount(<RemoveWalletFlow open onClose={() => undefined} />);
    await flush();
    expect(document.body.querySelector('[role="alertdialog"]')).not.toBeNull();
    const action = document.body.querySelector<HTMLButtonElement>('[data-overlay-action]')!;
    expect(action.disabled).toBe(true);
    await press(action);
    expect(d.proof).not.toHaveBeenCalled();
    await press(document.body.querySelector('[data-remove-wallet] input[type="checkbox"]')!);
    expect(document.body.querySelector<HTMLButtonElement>('[data-overlay-action]')!.disabled).toBe(
      false
    );
    await press(document.body.querySelector('[data-overlay-action]')!);
    expect(d.wallet.removeLocalWallet).toHaveBeenCalledWith(PROOF);
  });
});

describe('SecurityPage', () => {
  function passkeySwitch(): HTMLElement {
    const sw = document.body.querySelector<HTMLElement>('[role="switch"], input[type="checkbox"]');
    if (!sw) throw new Error('no switch');
    return sw;
  }

  test('the passkey switch asks the proof first and does nothing on cancel', async () => {
    const d = makeDeps({ proof: null });
    view = await mount(<SecurityPage />);
    await flush();
    await press(passkeySwitch());
    expect(d.proof).toHaveBeenCalledWith('add-passkey');
    expect(d.wallet.addLocalPasskey).not.toHaveBeenCalled();
  });

  test('with a proof the passkey is added', async () => {
    const d = makeDeps();
    view = await mount(<SecurityPage />);
    await flush();
    await press(passkeySwitch());
    expect(d.wallet.addLocalPasskey).toHaveBeenCalledWith(PROOF);
  });

  test('a failed passkey support check shows its unavailable message', async () => {
    h.support = async () => {
      throw new ProviderGapError('devicePasskeySupport');
    };
    makeDeps();
    view = await mount(<SecurityPage />);
    await flush();
    expect(view.container.textContent).toContain(W.supportUnavailable);
  });

  test('a browser wallet shows the one info box', async () => {
    makeDeps({ mode: 'injected' });
    view = await mount(<SecurityPage />);
    expect(view.query('[data-security-state="injected"]')).not.toBeNull();
  });
});

describe('DeviceLockPage', () => {
  test('turning the lock off asks the proof and does nothing on cancel', async () => {
    const d = makeDeps({ mode: 'embedded', lock: true, proof: null });
    view = await mount(<DeviceLockPage />);
    await press(bodyButton(W.deviceLockOff));
    expect(d.proof).toHaveBeenCalledWith('device-lock');
    expect(d.wallet.removeEmbeddedLock).not.toHaveBeenCalled();
  });

  test('setting the lock calls setEmbeddedLock with the new PIN', async () => {
    const d = makeDeps({ mode: 'embedded' });
    view = await mount(<DeviceLockPage />);
    await press(view.query('[data-test="pin-done"]')!);
    expect(d.wallet.setEmbeddedLock).toHaveBeenCalledWith('246810');
    expect(d.shell.pop).toHaveBeenCalled();
  });
});

describe('AutoLockPage', () => {
  test('a choice applies at once', async () => {
    const d = makeDeps();
    view = await mount(<AutoLockPage />);
    const rows = view.all<HTMLButtonElement>('[role="radio"]');
    expect(rows).toHaveLength(4);
    expect(rows[0].getAttribute('aria-checked')).toBe('true');
    await press(rows[1]);
    expect(d.wallet.setLocalIdleMinutes).toHaveBeenCalledWith(15);
  });
});

test('idle_choices_and_migration_from_one_minute', async () => {
  const key = localIdleRepository.registration.key;
  localStorage.removeItem(key);
  expect(localIdleRepository.read()).toBe(15);
  expect(IDLE_CHOICES).toEqual([5, 15, 30, 60]);
  localStorage.setItem(key, JSON.stringify({ version: 1, writtenAt: 1, value: 1 }));
  expect(localIdleRepository.read()).toBe(5);
  for (const minutes of IDLE_CHOICES) {
    localIdleRepository.write(minutes);
    expect(localIdleRepository.read()).toBe(minutes);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ version: 1, value: minutes });
  }
  const d = makeDeps();
  view = await mount(<AutoLockPage />);
  const rows = view.all<HTMLButtonElement>('[role="radio"]');
  expect(rows.map((row) => row.textContent)).toEqual(IDLE_CHOICES.map(W.minutes));
  await press(rows[3]);
  expect(d.wallet.setLocalIdleMinutes).toHaveBeenCalledWith(60);
  localStorage.removeItem(key);
});
