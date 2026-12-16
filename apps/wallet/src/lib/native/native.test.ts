// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { act, createElement, useLayoutEffect } from 'react';
import { mount, type Mounted } from '@/account/test/render';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import * as vaultModule from '@/lib/wallet/v2/vault';
import { recentRecipientsRepository } from '@/platform/storage/repositories';
import { selectStorageAccount } from '@/platform/storage/registry';
import {
  getNativeBridge,
  isNativeShell,
  withPlatformSecret,
  type PaxeerNativePlugin,
  type AppResumedEvent,
  type DeepLinkEvent,
} from './bridge';
import { addBiometricSlot, removeBiometricSlot } from './biometric-slot';
import { coverWallet, startResumeLock } from './resume-lock';
import { appLinkRoute, PAIRING_URI_EVENT, startDeepLinks } from './deep-links';
import { NATIVE_MESSAGES } from '@/lib/locale/native-messages';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import {
  requireExternalSecretVault,
  WalletProvider,
  useWallet,
  type WalletContextValue,
} from '@/wallet/WalletProvider';

const proof = { kind: 'pin', pin: '246810' } as const;
const secretBytes = () => Array.from({ length: 32 }, (_, index) => index + 1);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fakePlugin() {
  let resume: ((event: AppResumedEvent) => void | Promise<void>) | undefined;
  let deepLink: ((event: DeepLinkEvent) => void | Promise<void>) | undefined;
  const removed = vi.fn();
  const plugin: PaxeerNativePlugin = {
    vaultKey: {
      create: vi.fn(async () => ({ created: true })),
      unlock: vi.fn(async () => ({ secret: secretBytes() })),
      remove: vi.fn(async () => undefined),
    },
    resumeLock: { configure: vi.fn(async () => undefined) },
    addListener: vi.fn(async (name, listener) => {
      if (name === 'appResumed') resume = listener as typeof resume;
      else deepLink = listener as typeof deepLink;
      return {
        remove: async () => {
          removed(name);
          if (name === 'appResumed') resume = undefined;
          else deepLink = undefined;
        },
      };
    }) as PaxeerNativePlugin['addListener'],
  };
  return {
    plugin,
    removed,
    resume: (backgroundMs: number) => resume?.({ backgroundMs }),
    link: (url: string) => deepLink?.({ url }),
  };
}

afterEach(() => {
  delete window.Capacitor;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('injected bridge', () => {
  it('detects only an Android facade and needs no browser globals at import', async () => {
    expect(isNativeShell()).toBe(false);
    const { plugin } = fakePlugin();
    window.Capacitor = { Plugins: { PaxeerNative: plugin } };
    expect(getNativeBridge()).toBe(plugin);
    window.Capacitor.getPlatform = () => 'web';
    expect(getNativeBridge()).toBeNull();
    window.Capacitor.getPlatform = () => 'android';
    window.Capacitor.isNativePlatform = () => false;
    expect(getNativeBridge()).toBeNull();
    vi.stubGlobal('window', undefined);
    try {
      expect(isNativeShell()).toBe(false);
      await expect(import('./index')).resolves.toHaveProperty('startResumeLock');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([false, true])(
    'erases platform and vault secret copies after consumption (failure: %s)',
    async (fail) => {
      const { plugin } = fakePlugin();
      const original = secretBytes();
      vi.mocked(plugin.vaultKey.unlock).mockResolvedValue({ secret: original });
      let used: Uint8Array | undefined;
      const operation = withPlatformSecret(plugin, 'Unlock', async (bytes) => {
        used = bytes;
        expect([...bytes]).toEqual(secretBytes());
        if (fail) throw new Error('Vault refused');
        return 'opened';
      });
      if (fail) await expect(operation).rejects.toThrow('Vault refused');
      else await expect(operation).resolves.toBe('opened');
      expect(original).toEqual(new Array(32).fill(0));
      expect(used).toEqual(new Uint8Array(32));
    }
  );

  it.each(
    [[], [256, ...new Array<number>(31).fill(1)], new Array<number>(32).fill(1.5)].map(
      (secret) => ({ secret })
    )
  )('refuses malformed platform bytes', async ({ secret }) => {
    const { plugin } = fakePlugin();
    vi.mocked(plugin.vaultKey.unlock).mockResolvedValue({ secret });
    const use = vi.fn();
    await expect(withPlatformSecret(plugin, 'Unlock', use)).rejects.toThrow(
      'Invalid platform secret'
    );
    expect(use).not.toHaveBeenCalled();
    expect(secret.every((byte) => byte === 0)).toBe(true);
  });
});

function resumeOptions() {
  const uncover = vi.fn();
  return {
    session: vi.fn((): number | null => 4),
    unlock: vi.fn(async (_secret: Uint8Array, _epoch: number): Promise<void> => undefined),
    lock: vi.fn(async () => undefined),
    cover: vi.fn(() => uncover),
    reason: () => 'Unlock your wallet',
    uncover,
  };
}

describe('resume lock', () => {
  it('covers at 30 seconds, consumes the biometric secret, then uncovers', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    const prompt = deferred<{ secret: number[] }>();
    vi.mocked(native.plugin.vaultKey.unlock).mockImplementation(() => {
      expect(options.cover).toHaveBeenCalledOnce();
      return prompt.promise;
    });
    const stop = await startResumeLock(native.plugin, options);
    expect(native.plugin.resumeLock.configure).toHaveBeenCalledWith({ afterMs: 30_000 });
    await native.resume(29_999);
    expect(options.cover).not.toHaveBeenCalled();
    const resumed = native.resume(30_000);
    expect(options.cover).toHaveBeenCalledOnce();
    expect(options.uncover).not.toHaveBeenCalled();
    expect(native.plugin.vaultKey.unlock).toHaveBeenCalledWith({ reason: 'Unlock your wallet' });
    prompt.resolve({ secret: secretBytes() });
    await resumed;
    expect(options.unlock).toHaveBeenCalledOnce();
    expect(options.unlock.mock.calls[0][1]).toBe(4);
    expect(options.lock).not.toHaveBeenCalled();
    expect(options.uncover).toHaveBeenCalledOnce();
    await stop();
    await stop();
    expect(native.removed).toHaveBeenCalledExactlyOnceWith('appResumed');
    await native.resume(60_000);
    expect(options.cover).toHaveBeenCalledOnce();
  });

  it('does nothing for a locked wallet or another custody mode', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    options.session.mockReturnValue(null);
    const stop = await startResumeLock(native.plugin, options);
    await native.resume(90_000);
    expect(options.cover).not.toHaveBeenCalled();
    expect(native.plugin.vaultKey.unlock).not.toHaveBeenCalled();
    await stop();
  });

  it.each(['AUTH_CANCELLED', 'KEY_INVALIDATED', 'KEY_NOT_FOUND', 'AUTH_UNAVAILABLE', 'AUTH_BUSY'])(
    'locks before uncovering on %s',
    async (code) => {
      const native = fakePlugin();
      const options = resumeOptions();
      options.lock.mockImplementation(async () => {
        expect(options.uncover).not.toHaveBeenCalled();
      });
      vi.mocked(native.plugin.vaultKey.unlock).mockRejectedValue({ code });
      const stop = await startResumeLock(native.plugin, options);
      await native.resume(30_000);
      expect(options.lock).toHaveBeenCalledOnce();
      expect(options.unlock).not.toHaveBeenCalled();
      expect(options.uncover).toHaveBeenCalledOnce();
      await stop();
    }
  );

  it('keeps content covered for two failures and locks on the third native failure', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    const prompt = deferred<{ secret: number[] }>();
    vi.mocked(native.plugin.vaultKey.unlock).mockReturnValue(prompt.promise);
    let attempts = 0;
    const failBiometric = () => {
      if (++attempts === 3) prompt.reject({ code: 'AUTH_FAILED' });
    };
    const stop = await startResumeLock(native.plugin, options);
    const resumed = native.resume(30_000);
    failBiometric();
    failBiometric();
    await Promise.resolve();
    expect(options.lock).not.toHaveBeenCalled();
    expect(options.uncover).not.toHaveBeenCalled();
    failBiometric();
    await resumed;
    expect(options.lock).toHaveBeenCalledOnce();
    expect(native.plugin.vaultKey.unlock).toHaveBeenCalledOnce();
    await stop();
  });

  it('coalesces duplicate resume events until the full vault operation finishes', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    const opening = deferred<void>();
    options.unlock.mockReturnValue(opening.promise);
    const stop = await startResumeLock(native.plugin, options);
    const first = native.resume(30_000);
    const second = native.resume(60_000);
    await Promise.resolve();
    expect(first).toBe(second);
    expect(options.uncover).not.toHaveBeenCalled();
    expect(native.plugin.vaultKey.unlock).toHaveBeenCalledOnce();
    opening.resolve();
    await first;
    expect(options.uncover).toHaveBeenCalledOnce();
    await stop();
  });

  it.each([null, 5])('does not reopen a wallet after the session changes to %s', async (next) => {
    const native = fakePlugin();
    const options = resumeOptions();
    const prompt = deferred<{ secret: number[] }>();
    vi.mocked(native.plugin.vaultKey.unlock).mockReturnValue(prompt.promise);
    const stop = await startResumeLock(native.plugin, options);
    const resumed = native.resume(30_000);
    options.session.mockReturnValue(next);
    const secret = secretBytes();
    prompt.resolve({ secret });
    await resumed;
    expect(options.unlock).not.toHaveBeenCalled();
    expect(secret).toEqual(new Array(32).fill(0));
    await stop();
  });

  it('locks during disposal and ignores the late authentication result', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    const prompt = deferred<{ secret: number[] }>();
    vi.mocked(native.plugin.vaultKey.unlock).mockReturnValue(prompt.promise);
    const stop = await startResumeLock(native.plugin, options);
    const resumed = native.resume(30_000);
    await stop();
    expect(options.lock).toHaveBeenCalledOnce();
    prompt.resolve({ secret: secretBytes() });
    await resumed;
    expect(options.unlock).not.toHaveBeenCalled();
    expect(options.uncover).toHaveBeenCalledOnce();
  });

  it('locks on a vault refusal and preserves the cover if locking fails', async () => {
    const native = fakePlugin();
    const options = resumeOptions();
    options.unlock.mockRejectedValue(new Error('Slot refused'));
    options.lock.mockRejectedValue(new Error('Lock refused'));
    const stop = await startResumeLock(native.plugin, options);
    await expect(native.resume(30_000)).rejects.toThrow('Lock refused');
    expect(options.uncover).not.toHaveBeenCalled();
    options.lock.mockResolvedValue(undefined);
    await stop();
  });

  it('removes its listener when configuration fails', async () => {
    const native = fakePlugin();
    vi.mocked(native.plugin.resumeLock.configure).mockRejectedValue(new Error('Unavailable'));
    await expect(startResumeLock(native.plugin, resumeOptions())).rejects.toThrow('Unavailable');
    expect(native.removed).toHaveBeenCalledWith('appResumed');
  });

  it('makes content inert, prevents escape dismissal, and restores focus and inert state', () => {
    const content = document.createElement('main');
    const button = document.createElement('button');
    content.append(button);
    document.body.append(content);
    button.focus();
    const uncover = coverWallet(document, 'Wallet locked');
    const dialog = document.querySelector('dialog')!;
    expect(content.inert).toBe(true);
    expect(dialog.textContent).toBe('Wallet locked');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    uncover();
    expect(content.inert).not.toBe(true);
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

function biometricWallet() {
  return {
    checkProof: vi.fn(async () => undefined),
    addLocalExternalSecret: vi.fn(async (_proof: unknown, _secret: Uint8Array) => undefined),
    removeLocalExternalSecret: vi.fn(async (_proof: unknown) => undefined),
  };
}

describe('biometric slot', () => {
  it('checks proof before creating the key and seals its secret in the vault slot', async () => {
    const { plugin } = fakePlugin();
    const wallet = biometricWallet();
    vi.mocked(plugin.vaultKey.create).mockImplementation(async () => {
      expect(wallet.checkProof).toHaveBeenCalledWith(proof);
      return { created: true };
    });
    wallet.addLocalExternalSecret.mockImplementation(async (given, bytes) => {
      expect(given).toBe(proof);
      expect([...bytes]).toEqual(secretBytes());
    });
    await addBiometricSlot(plugin, wallet, proof, 'Unlock');
    expect(wallet.addLocalExternalSecret).toHaveBeenCalledOnce();
    expect(plugin.vaultKey.remove).not.toHaveBeenCalled();
  });

  it('refuses a wrong proof without touching the platform key', async () => {
    const { plugin } = fakePlugin();
    const wallet = biometricWallet();
    wallet.checkProof.mockRejectedValue({ code: 'PIN_REFUSED' });
    await expect(addBiometricSlot(plugin, wallet, proof, 'Unlock')).rejects.toEqual({
      code: 'PIN_REFUSED',
    });
    expect(plugin.vaultKey.create).not.toHaveBeenCalled();
    expect(plugin.vaultKey.unlock).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'cleans up only a newly created key after cancellation (created: %s)',
    async (created) => {
      const { plugin } = fakePlugin();
      vi.mocked(plugin.vaultKey.create).mockResolvedValue({ created });
      vi.mocked(plugin.vaultKey.unlock).mockRejectedValue({ code: 'AUTH_CANCELLED' });
      await expect(addBiometricSlot(plugin, biometricWallet(), proof, 'Unlock')).rejects.toEqual({
        code: 'AUTH_CANCELLED',
      });
      expect(plugin.vaultKey.remove).toHaveBeenCalledTimes(created ? 1 : 0);
    }
  );

  it('cleans up a new key when storing the slot fails', async () => {
    const { plugin } = fakePlugin();
    const wallet = biometricWallet();
    wallet.addLocalExternalSecret.mockRejectedValue(new Error('Storage refused'));
    await expect(addBiometricSlot(plugin, wallet, proof, 'Unlock')).rejects.toThrow(
      'Storage refused'
    );
    expect(plugin.vaultKey.remove).toHaveBeenCalledOnce();
  });

  it('removes the slot with proof before deleting the platform key', async () => {
    const { plugin } = fakePlugin();
    const wallet = biometricWallet();
    vi.mocked(plugin.vaultKey.remove).mockImplementation(async () => {
      expect(wallet.removeLocalExternalSecret).toHaveBeenCalledWith(proof);
    });
    await removeBiometricSlot(plugin, wallet, proof);
    expect(plugin.vaultKey.remove).toHaveBeenCalledOnce();
    wallet.removeLocalExternalSecret.mockRejectedValue({ code: 'PIN_REFUSED' });
    await expect(removeBiometricSlot(plugin, wallet, proof)).rejects.toEqual({
      code: 'PIN_REFUSED',
    });
    expect(plugin.vaultKey.remove).toHaveBeenCalledOnce();
  });

  it('requires the complete vault extension instead of accepting an unavailable slot', async () => {
    expect(() => requireExternalSecretVault({})).toThrow('biometric unlock is unavailable');
    const vault = {
      addExternalSecret: vi.fn(async () => undefined),
      removeExternalSecret: vi.fn(async () => undefined),
      unlockExternalSecret: vi.fn(async () => undefined),
    };
    expect(requireExternalSecretVault(vault)).toBe(vault);
  });
});

describe('deep links', () => {
  it('dispatches the pairing request body and routes App Links through the shell parser', async () => {
    const native = fakePlugin();
    const navigate = vi.fn();
    const pairing = vi.fn();
    window.addEventListener(PAIRING_URI_EVENT, pairing);
    const stop = await startDeepLinks(native.plugin, navigate);
    const uri = `wc:${'a'.repeat(64)}@2?relay-protocol=irn&symKey=${'b'.repeat(64)}`;
    await native.link(uri);
    expect(pairing).toHaveBeenCalledOnce();
    expect((pairing.mock.calls[0][0] as CustomEvent).detail).toEqual({ uri, source: 'deeplink' });
    await native.link('https://paxportwallet.com/wallet/?screen=receive');
    expect(navigate).toHaveBeenCalledWith({ name: 'receive' });
    await native.link('https://paxportwallet.com/wallet/?screen=contacts');
    expect(navigate).toHaveBeenCalledWith({ name: 'settings', page: 'contacts' });
    await stop();
    await native.link(uri);
    expect(pairing).toHaveBeenCalledOnce();
    expect(native.removed).toHaveBeenCalledWith('deepLink');
    window.removeEventListener(PAIRING_URI_EVENT, pairing);
  });

  it.each([
    'https://other.example/wallet/?screen=receive',
    'http://paxportwallet.com/wallet/',
    'https://paxportwallet.com.evil.example/wallet/',
    'https://user@paxportwallet.com/wallet/',
    'https://paxportwallet.com:444/wallet/',
    'https://paxportwallet.com/not-wallet/',
    'https://paxportwallet.com/wallet/?screen=receive&screen=send',
    'https://paxportwallet.com/wallet/?screen=send&to=bad',
    'https://paxportwallet.com/wallet/?screen=missing',
    'https://paxportwallet.com/wallet/?screen=%ZZ',
    'https://paxportwallet.com/wallet/#untrusted',
    'javascript:alert(1)',
  ])('refuses unsafe or malformed App Link %s', (url) => {
    expect(appLinkRoute(url)).toBeNull();
  });

  it.each(['wc:bad\nlink', `wc:${'x'.repeat(8192)}`])(
    'does not dispatch malformed pairing input',
    async (url) => {
      const native = fakePlugin();
      const dispatch = vi.spyOn(window, 'dispatchEvent');
      const stop = await startDeepLinks(native.plugin, vi.fn());
      await native.link(url);
      expect(dispatch).not.toHaveBeenCalled();
      await stop();
    }
  );
});

it('provides every native message in all ten interface languages', () => {
  expect(Object.keys(NATIVE_MESSAGES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    expect(Object.keys(NATIVE_MESSAGES[locale])).toEqual(Object.keys(NATIVE_MESSAGES.en));
    for (const value of Object.values(NATIVE_MESSAGES[locale])) expect(value.trim()).not.toBe('');
    if (locale !== 'en') expect(NATIVE_MESSAGES[locale].title).not.toBe(NATIVE_MESSAGES.en.title);
  }
});

it('passes proof and platform secrets through WalletProvider and preserves a manual lock', async () => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  const pin = '593827';
  const correctProof = { kind: 'pin', pin } as const;
  const originalCreate = vaultModule.createVault;
  let enabled = false;
  let platformSecret: Uint8Array | undefined;
  const opened = vi.fn();
  vi.spyOn(vaultModule, 'createVault').mockImplementation((options) => {
    const vault = originalCreate(options);
    const state = vault.state.bind(vault);
    return Object.assign(vault, {
      state: async () => ({ ...(await state()), hasExternalSecret: enabled }),
      addExternalSecret: async (given: vaultModule.VaultProof, secret: Uint8Array) => {
        await vault.checkProof(given);
        platformSecret = new Uint8Array(secret);
        enabled = true;
      },
      removeExternalSecret: async (given: vaultModule.VaultProof) => {
        await vault.checkProof(given);
        platformSecret?.fill(0);
        enabled = false;
      },
      unlockExternalSecret: async (secret: Uint8Array) => {
        expect(secret).toEqual(platformSecret);
        opened();
        await vault.unlockPin(pin);
      },
    });
  });
  let current: WalletContextValue | undefined;
  function Probe() {
    const value = useWallet();
    useLayoutEffect(() => {
      current = value;
    });
    return null;
  }
  let tree: Mounted | undefined;
  try {
    tree = await mount(
      createElement(WalletProvider, {
        config: null,
        identity: null,
        eventTarget: new EventTarget(),
        local: { store: createMemoryStore() },
        confirm: () => true,
        children: createElement(Probe),
      })
    );
    await act(async () => {
      await current!.createLocalWallet(`${'test '.repeat(11)}junk`, pin);
    });
    const secret = new Uint8Array(secretBytes());
    const address = current!.address;
    await act(async () => {
      await expect(
        current!.addLocalExternalSecret({ kind: 'pin', pin: '593828' }, secret)
      ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
    });
    expect(current!.localExternalSecretEnabled).toBe(false);
    await act(async () => {
      await current!.addLocalExternalSecret(correctProof, secret);
    });
    expect(current!.localExternalSecretEnabled).toBe(true);
    await act(async () => {
      current!.lockLocal();
    });
    expect(current!.status).toBe('locked');
    await act(async () => {
      await current!.unlockLocalExternalSecret(secret);
    });
    expect(current!.status).toBe('ready');
    expect(current!.address).toBe(address);
    const epoch = current!.writeEpoch;
    await act(async () => {
      current!.lockLocal();
    });
    await act(async () => {
      await expect(current!.unlockLocalExternalSecret(secret, epoch)).rejects.toThrow(
        'requires a connected wallet'
      );
    });
    expect(opened).toHaveBeenCalledOnce();
    expect(current!.status).toBe('locked');
    await act(async () => {
      await current!.unlockLocalPin(pin);
    });
    await act(async () => {
      await expect(
        current!.removeLocalExternalSecret({ kind: 'pin', pin: '593828' })
      ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
    });
    expect(current!.localExternalSecretEnabled).toBe(true);
    await act(async () => {
      await current!.removeLocalExternalSecret(correctProof);
    });
    expect(current!.localExternalSecretEnabled).toBe(false);
    const anotherAccount = '0x0000000000000000000000000000000000000002';
    const recipient = { address: anotherAccount, label: 'Recipient', timestamp: Date.now() };
    recentRecipientsRepository.write([recipient]);
    recentRecipientsRepository.write([recipient], anotherAccount);
    await act(async () => {
      await expect(
        current!.removeLocalWallet({ kind: 'pin', pin: '593828' })
      ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
    });
    expect(recentRecipientsRepository.read(address)).toEqual([recipient]);
    await act(async () => {
      await current!.removeLocalWallet(correctProof);
    });
    expect(recentRecipientsRepository.read(address)).toEqual([]);
    expect(recentRecipientsRepository.read(anotherAccount)).toEqual([recipient]);
  } finally {
    await tree?.unmount();
    platformSecret?.fill(0);
    vi.unstubAllGlobals();
    localStorage.clear();
    selectStorageAccount(null);
  }
});
