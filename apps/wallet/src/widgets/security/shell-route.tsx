'use client';

/**
 * Shell part of the Security view directory. Security is a group of pages of the Settings sheet
 * (`?screen=settings&page=security…`): this module exports them as one map, `securityShellPages`, which
 * `widgets/settings/shell-route.tsx` spreads into the Settings sheet's pages, and `securityDesktopPages`,
 * spread into its `desktop.pages`. It registers no route.
 */
import { useCallback, useEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useWallet } from '@/wallet/WalletProvider';
import { useShell, useShellCore } from '@/widgets/shell/useShell';
import { ShellCoreContext, type ShellCore } from '@/widgets/shell/context';
import { registerShellHost } from '@/widgets/shell/registerShellRoute';
import { getNativeMessages, useNativeMessages } from '@/lib/locale/native-messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { SETTINGS_INDEX, type SettingsIndexEntry } from '@/widgets/settings/settingsIndex';
import type { DesktopForm } from '@/domains/shell';
import type { DesktopWidth, ShellRouteComponent } from '@/widgets/shell/registerShellRoute';
import { AutoLockPage } from './AutoLockPage';
import { ChangePinPage } from './ChangePinPage';
import { useSecurityHeader } from './deps';
import { DeviceLockPage } from './DeviceLockPage';
import { SecretPage } from './SecretPage';
import { SecurityPage, nativeShellPresent } from './SecurityPage';
import { securityWording, useSecurityWording, type SecurityWording } from './wording';

/** Register the rows alongside the Security pages that render their search targets. */
export function registerSecuritySearchRows(): void {
  const wording = () => securityWording(preferencesRepository.read().language);
  const rows: SettingsIndexEntry[] = [
    {
      id: 'passkey',
      get title() {
        return nativeShellPresent()
          ? getNativeMessages(preferencesRepository.read().language).title
          : wording().passkey;
      },
      slug: 'security',
      get row() {
        return nativeShellPresent() ? 'biometric' : 'passkey';
      },
      get parent() {
        return wording().security;
      },
      get keywords() {
        return nativeShellPresent()
          ? ['fingerprint', 'face', 'biometric', this.title]
          : ['passkey', 'biometric', 'face', 'fingerprint', this.title];
      },
      icon: 'shield',
      modes: ['local'],
    },
    {
      id: 'remove-wallet',
      get title() {
        return wording().removeWallet;
      },
      slug: 'security',
      row: 'remove-wallet',
      get parent() {
        return wording().security;
      },
      get keywords() {
        return ['remove wallet', 'delete', 'erase', this.title];
      },
      icon: 'shield',
      modes: ['local'],
    },
  ];
  // Replace static entries so search follows the available unlock method and current language.
  const index = SETTINGS_INDEX as SettingsIndexEntry[];
  for (const row of rows) {
    const position = index.findIndex((entry) => entry.id === row.id);
    if (position === -1) index.push(row);
    else index[position] = row;
  }
}

registerSecuritySearchRows();

/** Finish a protected operation before applying its requested completion navigation. */
export function SecurityFlowScope({ children }: { children: ReactNode }) {
  const core = useShellCore();
  const latest = useRef(core);
  latest.current = core;
  const releases = useRef(new Set<() => void>());
  const pending = useRef<Array<() => void>>([]);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      pending.current = [];
      for (const release of releases.current) release();
      releases.current.clear();
    };
  }, []);

  const hold = useCallback((reason: string) => {
    const release = latest.current.hold(reason);
    releases.current.add(release);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      releases.current.delete(release);
      release();
      if (live.current && releases.current.size === 0) {
        const steps = pending.current;
        pending.current = [];
        for (const step of steps) step();
      }
    };
  }, []);

  const complete = useCallback((step: () => void) => {
    if (!live.current) return;
    if (releases.current.size) pending.current.push(step);
    else step();
  }, []);
  const pop = useCallback(() => complete(() => latest.current.pop()), [complete]);
  const popToRoot = useCallback(() => complete(() => latest.current.popToRoot()), [complete]);
  const closeSheet = useCallback<ShellCore['closeSheet']>(
    (options) => complete(() => latest.current.closeSheet(options)),
    [complete]
  );
  const value = useMemo(
    () => ({ ...core, hold, pop, popToRoot, closeSheet }),
    [core, hold, pop, popToRoot, closeSheet]
  );
  return <ShellCoreContext.Provider value={value}>{children}</ShellCoreContext.Provider>;
}

function page(
  titleKey: keyof Pick<
    SecurityWording,
    'security' | 'changePin' | 'autoLock' | 'deviceLock' | 'recoveryPhrase' | 'privateKey'
  >,
  Body: ComponentType,
  largeTitle = true
): ShellRouteComponent {
  function SecurityShellPage() {
    const title = useSecurityWording()[titleKey];
    useSecurityHeader({ variant: 'sheet-pushed', title, largeTitle }, [title]);
    return (
      <SecurityFlowScope>
        <Body />
      </SecurityFlowScope>
    );
  }
  SecurityShellPage.displayName = `SecurityShellPage(${titleKey})`;
  return SecurityShellPage;
}

const RecoveryPhrasePage = () => <SecretPage kind="phrase" />;
const PrivateKeyPage = () => <SecretPage kind="key" />;

/** The Security pages of the Settings sheet, keyed by page path. */
export const securityShellPages: Record<string, ShellRouteComponent> = {
  security: page('security', SecurityPage),
  'security/change-pin': page('changePin', ChangePinPage, false),
  'security/auto-lock': page('autoLock', AutoLockPage),
  'security/device-lock': page('deviceLock', DeviceLockPage, false),
  'security/recovery-phrase': page('recoveryPhrase', RecoveryPhrasePage, false),
  'security/private-key': page('privateKey', PrivateKeyPage, false),
};

/** Desktop forms of the Security pages: Change PIN is a 420 dialog; the others stay panes of the split. */
export const securityDesktopPages: Record<string, { form?: DesktopForm; width?: DesktopWidth }> = {
  'security/change-pin': { form: 'dialog', width: 420 },
};

let nativeSessionWork: Promise<void> = Promise.resolve();

export function NativeSessionHost() {
  const wallet = useWallet();
  const shell = useShell();
  const wording = useNativeMessages();
  const latest = useRef({ wallet, shell, wording });
  latest.current = { wallet, shell, wording };
  useEffect(() => {
    if (!nativeShellPresent()) return;
    let disposed = false;
    let stopResume: (() => Promise<void>) | undefined;
    let stopLinks: (() => Promise<void>) | undefined;
    const lock = () => {
      flushSync(() => latest.current.wallet.lockLocal());
    };
    const start = async () => {
      const native = await import('@/lib/native');
      if (disposed) return;
      const plugin = native.getNativeBridge();
      if (!plugin) return;
      stopResume = await native.startResumeLock(plugin, {
        session: () => {
          const current = latest.current.wallet;
          return current.mode === 'local' &&
            current.status === 'ready' &&
            current.hasLocalWallet &&
            !current.localState.locked
            ? current.writeEpoch
            : null;
        },
        unlock: (secret, epoch) => latest.current.wallet.unlockLocalExternalSecret(secret, epoch),
        lock,
        cover: () => native.coverWallet(document, latest.current.wording.covered),
        reason: () => latest.current.wording.reason,
      });
      if (disposed) {
        await stopResume();
        return;
      }
      stopLinks = await native.startDeepLinks(plugin, (route) =>
        latest.current.shell.navigate(route)
      );
      if (disposed) {
        await stopLinks();
        await stopResume();
      }
    };
    nativeSessionWork = nativeSessionWork.then(start).catch(async () => {
      lock();
      await stopResume?.();
      if (!disposed)
        latest.current.shell.toast({
          title: latest.current.wording.unavailable,
          variant: 'destructive',
        });
    });
    return () => {
      disposed = true;
      nativeSessionWork = nativeSessionWork
        .then(async () => {
          await stopLinks?.();
          await stopResume?.();
        })
        .catch(() => lock());
    };
  }, []);
  return null;
}

registerShellHost('native-session', NativeSessionHost);
