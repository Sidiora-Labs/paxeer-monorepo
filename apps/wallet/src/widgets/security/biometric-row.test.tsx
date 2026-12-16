// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { PaxeerNativePlugin, AppResumedEvent, DeepLinkEvent } from '@/lib/native/bridge';
import type { VaultProof } from '@/lib/wallet/v2/vault';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import {
  SETTINGS_INDEX,
  searchSettings,
  type SettingsIndexEntry,
} from '@/widgets/settings/settingsIndex';
import { preferencesRepository } from '@/platform/storage/repositories';
import { NATIVE_MESSAGES } from '@/lib/locale/native-messages';
import { SUPPORTED_LOCALES } from '@/lib/locale';

const h = vi.hoisted(() => ({
  deps: null as unknown as { wallet: Record<string, unknown>; proof: unknown; shell: unknown },
  loads: 0,
  register: vi.fn(),
}));

vi.mock('./deps', () => ({ useSecurityDeps: () => h.deps, useSecurityHeader: () => undefined }));
vi.mock('@/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('@/wallet/WalletProvider')>()),
  useWallet: () => h.deps.wallet,
}));
vi.mock('@/widgets/shell/useShell', async (original) => ({
  ...(await original<typeof import('@/widgets/shell/useShell')>()),
  useShell: () => h.deps.shell,
}));
vi.mock('@/widgets/shell/registerShellRoute', async (original) => ({
  ...(await original<typeof import('@/widgets/shell/registerShellRoute')>()),
  registerShellHost: h.register,
}));
vi.mock('@/lib/native', async (original) => {
  h.loads += 1;
  return original<typeof import('@/lib/native')>();
});

import { LocalLockRows, SecurityPage } from './SecurityPage';
import { NativeSessionHost, SecurityFlowScope, registerSecuritySearchRows } from './shell-route';

function nativePlugin() {
  let resume: ((event: AppResumedEvent) => void | Promise<void>) | undefined;
  let link: ((event: DeepLinkEvent) => void | Promise<void>) | undefined;
  const removed = vi.fn();
  const plugin: PaxeerNativePlugin = {
    vaultKey: {
      create: vi.fn(async () => ({ created: true })),
      unlock: vi.fn(async () => ({ secret: new Array(32).fill(17) })),
      remove: vi.fn(async () => undefined),
    },
    resumeLock: { configure: vi.fn(async () => undefined) },
    addListener: vi.fn(async (name, listener) => {
      if (name === 'appResumed') resume = listener as typeof resume;
      else link = listener as typeof link;
      return {
        remove: async () => {
          removed(name);
          if (name === 'appResumed') resume = undefined;
          else link = undefined;
        },
      };
    }) as PaxeerNativePlugin['addListener'],
  };
  window.Capacitor = {
    getPlatform: () => 'android',
    isNativePlatform: () => true,
    Plugins: { PaxeerNative: plugin },
  };
  return {
    plugin,
    removed,
    resume: (backgroundMs: number) => resume?.({ backgroundMs }),
    link: (url: string) => link?.({ url }),
  };
}

const proof: VaultProof = { kind: 'pin', pin: '246810' };
function dependencies() {
  const wallet = {
    mode: 'local',
    status: 'ready',
    hasLocalWallet: true,
    writeEpoch: 3,
    activeAccount: { id: 'local:one' },
    localState: { hasWallet: true, hasPasskey: false, locked: false },
    localExternalSecretEnabled: false,
    localIdleMinutes: 15,
    checkProof: vi.fn(async () => undefined),
    addLocalExternalSecret: vi.fn(async (_proof: VaultProof, bytes: Uint8Array) => {
      expect([...bytes]).toEqual(new Array(32).fill(17));
      wallet.localExternalSecretEnabled = true;
    }),
    removeLocalExternalSecret: vi.fn(async () => {
      wallet.localExternalSecretEnabled = false;
    }),
    unlockLocalExternalSecret: vi.fn(async () => undefined),
    lockLocal: vi.fn(() => {
      wallet.status = 'locked';
      wallet.localState.locked = true;
    }),
    addLocalPasskey: vi.fn(),
    removeLocalPasskey: vi.fn(),
  };
  const shell = {
    hold: vi.fn(() => vi.fn()),
    toast: vi.fn(),
    navigate: vi.fn(),
    pushSheetPage: vi.fn(),
  };
  const ask = vi.fn(async (): Promise<VaultProof | null> => proof);
  h.deps = { wallet, proof: ask, shell };
  return { wallet, shell, ask };
}

let view: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  await act(async () => {
    await Promise.resolve();
  });
  delete window.Capacitor;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('native security integration', () => {
  it('keeps the web passkey row and never imports native code outside the app', async () => {
    dependencies();
    expect(h.loads).toBe(0);
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
        <NativeSessionHost />
      </LocaleProvider>
    );
    expect(view.query('[data-settings-row="passkey"]')).not.toBeNull();
    expect(view.query('[data-settings-row="biometric"]')).toBeNull();
    expect(h.loads).toBe(0);
    expect(h.register).toHaveBeenCalledWith('native-session', NativeSessionHost);
  });

  it('treats a web Capacitor facade as the browser and leaves native code unloaded', async () => {
    dependencies();
    nativePlugin();
    window.Capacitor!.getPlatform = () => 'web';
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
        <NativeSessionHost />
      </LocaleProvider>
    );
    expect(view.query('[data-settings-row="passkey"]')).not.toBeNull();
    expect(h.loads).toBe(0);
  });

  it('replaces the passkey row and enrolls only after proof and a native biometric', async () => {
    const { wallet, shell, ask } = dependencies();
    const { plugin } = nativePlugin();
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
      </LocaleProvider>
    );
    expect(view.query('[data-settings-row="passkey"]')).toBeNull();
    expect(view.text('[data-settings-row="biometric"]')).toContain('Fingerprint and face unlock');
    await view.click('[role="switch"]');
    await view.until(() => shell.toast.mock.calls.length === 1);
    expect(ask).toHaveBeenCalledWith('device-lock');
    expect(wallet.checkProof).toHaveBeenCalledWith(proof);
    expect(plugin.vaultKey.create).toHaveBeenCalledOnce();
    expect(plugin.vaultKey.unlock).toHaveBeenCalledWith({ reason: 'Unlock your wallet' });
    expect(wallet.addLocalExternalSecret).toHaveBeenCalledOnce();
    expect(view.query('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    expect(wallet.addLocalPasskey).not.toHaveBeenCalled();
    expect(shell.hold.mock.results[0].value).toHaveBeenCalledOnce();
  });

  it('removes biometric access with proof, then removes the platform key', async () => {
    const { wallet, shell } = dependencies();
    wallet.localExternalSecretEnabled = true;
    const { plugin } = nativePlugin();
    vi.mocked(plugin.vaultKey.remove).mockImplementation(async () => {
      expect(wallet.removeLocalExternalSecret).toHaveBeenCalledWith(proof);
    });
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
      </LocaleProvider>
    );
    await view.click('[role="switch"]');
    await view.until(() => shell.toast.mock.calls.length === 1);
    expect(plugin.vaultKey.remove).toHaveBeenCalledOnce();
    expect(view.query('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
  });

  it('leaves enrollment unchanged when proof is cancelled', async () => {
    const { wallet, ask, shell } = dependencies();
    ask.mockResolvedValue(null);
    const { plugin } = nativePlugin();
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
      </LocaleProvider>
    );
    await view.click('[role="switch"]');
    expect(plugin.vaultKey.create).not.toHaveBeenCalled();
    expect(wallet.addLocalExternalSecret).not.toHaveBeenCalled();
    expect(shell.toast).not.toHaveBeenCalled();
  });

  it('retries a refused PIN before creating a platform key', async () => {
    const { wallet, ask, shell } = dependencies();
    wallet.checkProof.mockRejectedValueOnce({ code: 'PIN_REFUSED' });
    const { plugin } = nativePlugin();
    view = await mount(
      <LocaleProvider>
        <LocalLockRows />
      </LocaleProvider>
    );
    await view.click('[role="switch"]');
    await view.until(() => shell.toast.mock.calls.length === 1);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenLastCalledWith('device-lock', { previousError: { code: 'PIN_REFUSED' } });
    expect(plugin.vaultKey.create).toHaveBeenCalledOnce();
  });

  it.each(['AUTH_CANCELLED', 'AUTH_UNAVAILABLE', 'KEY_INVALIDATED', 'KEY_STORAGE_FAILED'])(
    'handles enrollment refusal %s without exposing native errors',
    async (code) => {
      const { wallet, shell } = dependencies();
      const { plugin } = nativePlugin();
      vi.mocked(plugin.vaultKey.unlock).mockRejectedValue({
        code,
        message: 'private error details',
      });
      view = await mount(
        <LocaleProvider>
          <LocalLockRows />
        </LocaleProvider>
      );
      await view.click('[role="switch"]');
      await view.until(() => !view!.query<HTMLButtonElement>('[role="switch"]')?.disabled);
      expect(wallet.addLocalExternalSecret).not.toHaveBeenCalled();
      expect(plugin.vaultKey.remove).toHaveBeenCalledOnce();
      if (code === 'AUTH_CANCELLED') expect(shell.toast).not.toHaveBeenCalled();
      else {
        expect(shell.toast).toHaveBeenCalledOnce();
        expect(JSON.stringify(shell.toast.mock.calls)).not.toContain('private error details');
        expect(JSON.stringify(shell.toast.mock.calls)).not.toContain(code);
      }
    }
  );

  it('starts both listeners once in StrictMode and removes them on unmount', async () => {
    const { wallet, shell } = dependencies();
    const native = nativePlugin();
    view = await mount(
      <StrictMode>
        <NativeSessionHost />
      </StrictMode>
    );
    await view.until(() => vi.mocked(native.plugin.addListener).mock.calls.length === 2);
    expect(native.plugin.resumeLock.configure).toHaveBeenCalledExactlyOnceWith({ afterMs: 30_000 });
    expect(native.plugin.addListener).toHaveBeenCalledTimes(2);
    await act(async () => {
      await native.resume(30_000);
    });
    expect(wallet.unlockLocalExternalSecret).toHaveBeenCalledWith(new Uint8Array(32), 3);
    expect(wallet.lockLocal).not.toHaveBeenCalled();
    await native.link('https://paxportwallet.com/wallet/?screen=receive');
    expect(shell.navigate).toHaveBeenCalledWith({ name: 'receive' });
    const pairing = vi.fn();
    window.addEventListener('paxeer:pairing-uri', pairing);
    await native.link('wc:pairing@2?relay-protocol=irn');
    expect((pairing.mock.calls[0][0] as CustomEvent).detail).toEqual({
      uri: 'wc:pairing@2?relay-protocol=irn',
      source: 'deeplink',
    });
    window.removeEventListener('paxeer:pairing-uri', pairing);
    await view.unmount();
    view = undefined;
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.removed.mock.calls.map(([name]) => name).sort()).toEqual([
      'appResumed',
      'deepLink',
    ]);
  });

  it('keeps an opaque web cover until cancellation has locked the wallet', async () => {
    const { wallet } = dependencies();
    const native = nativePlugin();
    let cancel!: (error: unknown) => void;
    vi.mocked(native.plugin.vaultKey.unlock).mockReturnValue(
      new Promise((_resolve, reject) => {
        cancel = reject;
      })
    );
    view = await mount(<NativeSessionHost />);
    await view.until(() => vi.mocked(native.plugin.addListener).mock.calls.length === 2);
    const resumed = native.resume(30_000);
    expect(document.querySelector('[data-native-resume-cover]')).not.toBeNull();
    await act(async () => {
      cancel({ code: 'AUTH_CANCELLED' });
      await resumed;
    });
    expect(wallet.lockLocal).toHaveBeenCalledOnce();
    expect(wallet.status).toBe('locked');
    expect(document.querySelector('[data-native-resume-cover]')).toBeNull();
  });

  it('locks the wallet and gives a plain error if listener setup fails', async () => {
    const { wallet, shell } = dependencies();
    const native = nativePlugin();
    vi.mocked(native.plugin.resumeLock.configure).mockRejectedValue(new Error('Unavailable'));
    view = await mount(<NativeSessionHost />);
    await view.until(() => shell.toast.mock.calls.length === 1);
    expect(wallet.lockLocal).toHaveBeenCalledOnce();
    expect(native.removed).toHaveBeenCalledWith('appResumed');
    expect(shell.toast).toHaveBeenCalledWith({
      title: 'Biometric unlock is unavailable. Use your PIN.',
      variant: 'destructive',
    });
  });
});

describe('Security completion navigation', () => {
  it('keeps navigation blocked until every operation releases, then applies completion once', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=settings&page=security/change-pin');
    let outer!: ShellCore;
    let inner!: ShellCore;
    function Inner() {
      const shell = useShellCore();
      useLayoutEffect(() => {
        inner = shell;
      });
      return null;
    }
    function Outer() {
      const shell = useShellCore();
      useLayoutEffect(() => {
        outer = shell;
      });
      return (
        <SecurityFlowScope>
          <Inner />
        </SecurityFlowScope>
      );
    }
    view = await mount(
      <ShellProvider config={OPEN_CONFIG}>
        <Outer />
      </ShellProvider>
    );
    const initialDepth = outer.location.sheets[0].length;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    await act(async () => {
      releaseFirst = inner.hold('security-change-pin');
      releaseSecond = inner.hold('security-proof');
      outer.pop();
      inner.pop();
    });
    expect(outer.location.sheets).toHaveLength(1);
    await act(async () => {
      releaseFirst();
      releaseFirst();
    });
    expect(outer.location.sheets).toHaveLength(1);
    expect(outer.holds).toEqual(['security-proof']);
    await act(async () => {
      releaseSecond();
      releaseSecond();
    });
    await view.until(() => outer.location.sheets[0]?.length === initialDepth - 1);
    expect(outer.location.sheets[0]).toHaveLength(initialDepth - 1);
    expect(outer.holds).toEqual([]);
  });

  it('releases its holds and drops completion navigation when its page unmounts', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=settings&page=security');
    let outer!: ShellCore;
    let inner!: ShellCore;
    let hide!: () => void;
    function Inner() {
      const shell = useShellCore();
      useLayoutEffect(() => {
        inner = shell;
      });
      return null;
    }
    function Outer() {
      const shell = useShellCore();
      const [visible, setVisible] = useState(true);
      useLayoutEffect(() => {
        outer = shell;
        hide = () => setVisible(false);
      });
      return visible ? (
        <SecurityFlowScope>
          <Inner />
        </SecurityFlowScope>
      ) : null;
    }
    view = await mount(
      <ShellProvider config={OPEN_CONFIG}>
        <Outer />
      </ShellProvider>
    );
    let release!: () => void;
    await act(async () => {
      release = inner.hold('security-remove-wallet');
      inner.closeSheet({ all: true });
      hide();
    });
    expect(outer.holds).toEqual([]);
    expect(outer.location.sheets).toHaveLength(1);
    await act(async () => {
      release();
    });
    expect(outer.location.sheets).toHaveLength(1);
  });
});

describe('Security search registration', () => {
  const options = { mode: 'local' as const, hasPage: (slug: string) => slug === 'security' };

  it.each([false, true])(
    'registers dynamic security search with existing entries: %s',
    (existing) => {
      const index = SETTINGS_INDEX as SettingsIndexEntry[];
      const saved = [...index];
      try {
        index.splice(
          0,
          index.length,
          ...saved.filter((entry) => !['passkey', 'remove-wallet'].includes(entry.id))
        );
        if (existing) {
          index.push(
            {
              id: 'passkey',
              title: 'Passkey',
              slug: 'security',
              row: 'passkey',
              parent: 'Security and privacy',
              keywords: ['fingerprint'],
              icon: 'shield',
              modes: ['local'],
            },
            {
              id: 'remove-wallet',
              title: 'Remove wallet',
              slug: 'security',
              row: 'remove-wallet',
              parent: 'Security and privacy',
              keywords: ['delete'],
              icon: 'shield',
              modes: ['local'],
            }
          );
        }
        registerSecuritySearchRows();
        registerSecuritySearchRows();
        for (const id of ['passkey', 'remove-wallet'])
          expect(index.filter((entry) => entry.id === id)).toHaveLength(1);
        expect(searchSettings('fingerprint', options).map((entry) => entry.row)).toEqual([
          'passkey',
        ]);
        expect(searchSettings('erase', options).map((entry) => entry.row)).toEqual(['remove-wallet']);
        nativePlugin();
        expect(searchSettings('fingerprint', options).map((entry) => entry.row)).toEqual([
          'biometric',
        ]);
        expect(
          searchSettings(NATIVE_MESSAGES.en.title, options).map((entry) => entry.row)
        ).toEqual(['biometric']);
      } finally {
        index.splice(0, index.length, ...saved);
      }
    }
  );

  it('registers each visible web security row once and makes it discoverable before opening Settings', async () => {
    registerSecuritySearchRows();
    registerSecuritySearchRows();
    for (const id of ['passkey', 'remove-wallet'])
      expect(SETTINGS_INDEX.filter((entry) => entry.id === id)).toHaveLength(1);
    const passkey = searchSettings('passkey', options);
    const removal = searchSettings('remove wallet', options);
    expect(passkey.map((entry) => entry.row)).toEqual(['passkey']);
    expect(removal.map((entry) => entry.row)).toEqual(['remove-wallet']);
    dependencies();
    view = await mount(
      <LocaleProvider>
        <SecurityPage />
      </LocaleProvider>
    );
    for (const entry of [...passkey, ...removal])
      expect(view.all(`[data-settings-row="${entry.row}"]`)).toHaveLength(1);
  });

  it('routes native biometric search to the biometric row, never to the missing passkey row', async () => {
    dependencies();
    nativePlugin();
    const matches = searchSettings('fingerprint', options);
    expect(matches.map((entry) => entry.row)).toEqual(['biometric']);
    expect(matches[0].title).toBe(NATIVE_MESSAGES.en.title);
    view = await mount(
      <LocaleProvider>
        <SecurityPage />
      </LocaleProvider>
    );
    expect(view.all(`[data-settings-row="${matches[0].row}"]`)).toHaveLength(1);
    expect(view.query('[data-settings-row="passkey"]')).toBeNull();
  });

  it('keeps device-wallet rows out of other custody modes and unregistered pages', () => {
    for (const mode of ['embedded', 'injected', null] as const) {
      expect(searchSettings('passkey', { ...options, mode })).toEqual([]);
      expect(searchSettings('remove wallet', { ...options, mode })).toEqual([]);
    }
    expect(searchSettings('remove wallet', { ...options, hasPage: () => false })).toEqual([]);
  });

  it('uses the selected language for native search titles and keywords', () => {
    nativePlugin();
    for (const language of SUPPORTED_LOCALES) {
      preferencesRepository.update((current) => ({ ...current, language }));
      const title = NATIVE_MESSAGES[language].title;
      expect(searchSettings(title, options).map((entry) => entry.title)).toContain(title);
      expect(searchSettings(title, options).map((entry) => entry.row)).toContain('biometric');
    }
  });
});
