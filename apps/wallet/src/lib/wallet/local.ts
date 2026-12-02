import type { ConfirmRequest } from '@paxeer/wallet';
import * as passkey from './v2/passkey';
import type { PasskeyBrowser, PasskeyEnrollmentOptions } from './v2/passkey';
import type { LocalProviderOptions } from './v2/provider';
import { WalletSession } from './v2/session';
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
  const session = new WalletSession<VaultHolding, unknown>({
    now,
    setTimeout:
      environment.timers?.setTimeout ?? ((callback, delay) => setTimeout(callback, delay)),
    clearTimeout:
      environment.timers?.clearTimeout ??
      ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)),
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
    vault(): Promise<ReturnType<typeof createVault>> {
      if (!available) return Promise.reject(new Error('LOCAL_WALLET_UNAVAILABLE'));
      pending ??= (async () => {
        const deviceStore = await store();
        const browser = environment.browser ?? {
          credentials: typeof navigator === 'undefined' ? undefined : navigator.credentials,
          PublicKeyCredential:
            typeof PublicKeyCredential === 'undefined' ? undefined : PublicKeyCredential,
        };
        return createVault({
          ...options,
          store: deviceStore,
          session,
          passkey,
          browser,
          enrollment: environment.enrollment ?? {
            rpName: 'Paxeer Wallet',
            hostname: typeof window === 'undefined' ? '' : window.location.hostname,
            displayLabel: 'Wallet on this device',
          },
          clock: now,
        });
      })();
      return pending;
    },
  };
}
