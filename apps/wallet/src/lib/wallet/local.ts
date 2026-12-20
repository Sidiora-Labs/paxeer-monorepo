import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import * as passkey from './v2/passkey';
import type { PasskeyBrowser, PasskeyEnrollmentOptions } from './v2/passkey';
import type { LocalProviderOptions } from './v2/provider';
import { WalletSession, type SessionChannel, type IdleMinutes } from './v2/session';
import { createKeptSession } from './v2/session-keep';
import type { SessionBrowserDocument, SessionBrowserWindow } from './v2/session-browser';
import { createBrowserStore, type WalletStore } from './v2/store';
import { createVault, VaultHolding } from './v2/vault';

export interface LocalWalletEnvironment {
  readonly store?: WalletStore;
  readonly browser?: PasskeyBrowser;
  readonly enrollment?: PasskeyEnrollmentOptions;
  readonly now?: () => number;
  readonly timers?: {
    readonly setTimeout: (callback: () => void, delay: number) => unknown;
    readonly clearTimeout: (timer: unknown) => void;
  };
  readonly window?: SessionBrowserWindow;
  readonly document?: SessionBrowserDocument;
}

export function createLocalWalletEngine(
  environment: LocalWalletEnvironment,
  options: Pick<LocalProviderOptions, 'chainId' | 'read' | 'fee'> & {
    readonly confirm: (request: ConfirmRequest) => boolean | Promise<boolean>;
    readonly custodyChoice?: Parameters<typeof createVault>[0]['custodyChoice'];
  }
) {
  const now = environment.now ?? Date.now;
  let kept: ReturnType<typeof createKeptSession> | undefined;
  let channel: SessionChannel | undefined;
  const setTimer =
    environment.timers?.setTimeout ??
    ((callback: () => void, delay: number) => setTimeout(callback, delay));
  const clearTimer =
    environment.timers?.clearTimeout ??
    ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const session = new WalletSession<VaultHolding, unknown>({
    now,
    setTimeout: (callback, delay) =>
      setTimer(async () => {
        try {
          await kept?.restore();
          if (!kept || session.state === 'locked') callback();
        } catch {
          session.lock();
        }
      }, delay),
    clearTimeout: clearTimer,
  });
  const available = environment.store !== undefined || typeof indexedDB !== 'undefined';
  let pending: Promise<ReturnType<typeof createVault>> | undefined;
  let pendingStore: Promise<WalletStore> | undefined;
  function store(): Promise<WalletStore> {
    if (!available) return Promise.reject(new Error('LOCAL_WALLET_UNAVAILABLE'));
    pendingStore ??= environment.store
      ? Promise.resolve(environment.store)
      : createBrowserStore(indexedDB);
    return pendingStore;
  }
  return {
    available,
    session,
    now,
    store,
    async restore(): Promise<void> {
      await this.vault();
      await kept!.restore();
    },
    async activity(): Promise<void> {
      await this.vault();
      await kept!.activity();
    },
    async setIdleMinutes(minutes: IdleMinutes): Promise<void> {
      await this.vault();
      await kept!.setIdleMinutes(minutes);
    },
    attachChannel(next: SessionChannel | undefined): void {
      channel = next;
      kept?.attachChannel(next);
    },
    release(): void {
      kept?.release();
      session.release();
    },
    async flush(): Promise<void> {
      await kept?.flush();
    },
    vault(): Promise<ReturnType<typeof createVault>> {
      if (!available) return Promise.reject(new Error('LOCAL_WALLET_UNAVAILABLE'));
      pending ??= (async () => {
        const deviceStore = await store();
        kept = createKeptSession({
          store: deviceStore,
          crypto,
          clock: { now, setTimeout: setTimer, clearTimeout: clearTimer },
          session,
          channel,
        });
        await kept.restore();
        const browser = environment.browser ?? {
          credentials: typeof navigator === 'undefined' ? undefined : navigator.credentials,
          PublicKeyCredential:
            typeof PublicKeyCredential === 'undefined' ? undefined : PublicKeyCredential,
        };
        const vault = createVault({
          ...options,
          store: deviceStore,
          session: kept.session,
          keepSession: true,
          beforeOperation: kept.beforeOperation,
          afterOperation: kept.persist,
          passkey,
          browser,
          enrollment: environment.enrollment ?? {
            rpName: 'Paxeer Wallet',
            hostname: typeof window === 'undefined' ? '' : window.location.hostname,
            displayLabel: 'Wallet on this device',
          },
          clock: now,
        });
        return {
          ...vault,
          async changePin(proof, nextPin) {
            await vault.changePin(proof, nextPin);
            await kept!.persist(true);
          },
        } satisfies ReturnType<typeof createVault>;
      })();
      return pending;
    },
  };
}
