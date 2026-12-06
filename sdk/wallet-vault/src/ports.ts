import { createPasskey, type PasskeyBrowser } from './passkey.js';
import type { LocalProviderOptions } from './provider.js';
import type { SessionChannel } from './session.js';

export interface RequestArguments {
  readonly method: string;
  readonly params?: readonly unknown[] | Record<string, unknown>;
}

export type ProviderEvent =
  | 'connect'
  | 'disconnect'
  | 'accountsChanged'
  | 'chainChanged'
  | 'message';
export type ProviderListener = (...args: unknown[]) => void;
export interface Eip1193Provider {
  request(args: RequestArguments): Promise<unknown>;
  on(event: ProviderEvent, listener: ProviderListener): unknown;
  removeListener(event: ProviderEvent, listener: ProviderListener): unknown;
}

export interface VaultClock {
  now(): number;
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface OpenVaultPorts {
  readonly indexedDB: IDBFactory;
  readonly crypto: Crypto;
  readonly credentials?: PasskeyBrowser['credentials'];
  readonly clock: VaultClock | (() => number);
  readonly hostname: string;
  readonly broadcast?: (name: string) => SessionChannel;
  readonly PublicKeyCredential?: PasskeyBrowser['PublicKeyCredential'];
  readonly idleMinutes?: 1 | 5 | 15 | 30 | 60;
  readonly read?: LocalProviderOptions['read'];
  readonly fee?: LocalProviderOptions['fee'];
  readonly chainId?: LocalProviderOptions['chainId'];
}

export function browserCrypto(): Crypto {
  return globalThis.crypto;
}

export function vaultClock(clock: OpenVaultPorts['clock']): VaultClock {
  return typeof clock === 'function'
    ? {
        now: clock,
        setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
        clearTimeout: (timer) =>
          globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
      }
    : clock;
}

export const isPasskeySupported = (
  ...args: Parameters<ReturnType<typeof createPasskey>['isPasskeySupported']>
) => createPasskey(browserCrypto()).isPasskeySupported(...args);
export const devicePasskeySupport = (
  ...args: Parameters<ReturnType<typeof createPasskey>['devicePasskeySupport']>
) => createPasskey(browserCrypto()).devicePasskeySupport(...args);
export const enrolPasskey = (
  ...args: Parameters<ReturnType<typeof createPasskey>['enrolPasskey']>
) => createPasskey(browserCrypto()).enrolPasskey(...args);
export const unlockPasskey = (
  ...args: Parameters<ReturnType<typeof createPasskey>['unlockPasskey']>
) => createPasskey(browserCrypto()).unlockPasskey(...args);
