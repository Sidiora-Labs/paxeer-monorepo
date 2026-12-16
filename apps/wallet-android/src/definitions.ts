export interface NativeListenerHandle {
  remove(): Promise<void>;
}

export interface AppResumedEvent {
  backgroundMs: number;
}

export interface DeepLinkEvent {
  url: string;
}

export type NativeErrorCode =
  | 'INVALID_ARGUMENT'
  | 'AUTH_BUSY'
  | 'AUTH_UNAVAILABLE'
  | 'AUTH_CANCELLED'
  | 'AUTH_FAILED'
  | 'KEY_NOT_FOUND'
  | 'KEY_INVALIDATED'
  | 'KEY_STORAGE_FAILED';

/** Android shell API at window.Capacitor.Plugins.PaxeerNative; contract: ../BRIDGE.md. */
export interface PaxeerNativePlugin {
  vaultKey: {
    /** Existing slots are preserved and return created: false. */
    create(): Promise<{ created: boolean }>;
    /** Exactly 32 unsigned bytes; consume as Uint8Array and do not persist them. */
    unlock(options: { reason: string }): Promise<{ secret: number[] }>;
    remove(): Promise<void>;
  };
  resumeLock: {
    /** Milliseconds, from 0 to 2147483647; defaults to 30000. */
    configure(options: { afterMs: number }): Promise<void>;
  };
  /**
   * Register one resume handler. Return its full lock/unlock promise: the opaque
   * native cover remains until it settles successfully and the web view draws.
   * Catch AUTH_CANCELLED/AUTH_FAILED, lock the wallet, and show PIN before returning.
   * A rejected handler keeps the cover in place.
   */
  addListener(
    event: 'appResumed',
    listener: (event: AppResumedEvent) => void | Promise<void>,
  ): Promise<NativeListenerHandle>;
  addListener(
    event: 'deepLink',
    listener: (event: DeepLinkEvent) => void | Promise<void>,
  ): Promise<NativeListenerHandle>;
}
