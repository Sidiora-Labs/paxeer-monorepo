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

/** C13: the facade injected by the Android app, without a web plugin dependency. */
export interface PaxeerNativePlugin {
  vaultKey: {
    create(): Promise<{ created: boolean }>;
    unlock(options: { reason: string }): Promise<{ secret: number[] }>;
    remove(): Promise<void>;
  };
  resumeLock: {
    configure(options: { afterMs: number }): Promise<void>;
  };
  addListener(
    event: 'appResumed',
    listener: (event: AppResumedEvent) => void | Promise<void>
  ): Promise<NativeListenerHandle>;
  addListener(
    event: 'deepLink',
    listener: (event: DeepLinkEvent) => void | Promise<void>
  ): Promise<NativeListenerHandle>;
}

declare global {
  interface Window {
    Capacitor?: {
      getPlatform?(): string;
      isNativePlatform?(): boolean;
      Plugins?: { PaxeerNative?: PaxeerNativePlugin };
    };
  }
}

export function getNativeBridge(): PaxeerNativePlugin | null {
  if (typeof window === 'undefined') return null;
  const capacitor = window.Capacitor;
  if (
    !capacitor ||
    capacitor.isNativePlatform?.() === false ||
    (capacitor.getPlatform && capacitor.getPlatform() !== 'android')
  )
    return null;
  return capacitor.Plugins?.PaxeerNative ?? null;
}

export function isNativeShell(): boolean {
  return getNativeBridge() !== null;
}

/** Consume and erase both copies, including when a vault operation rejects. */
export async function withPlatformSecret<T>(
  plugin: PaxeerNativePlugin,
  reason: string,
  use: (secret: Uint8Array) => Promise<T>
): Promise<T> {
  const { secret } = await plugin.vaultKey.unlock({ reason });
  let bytes: Uint8Array | undefined;
  try {
    if (
      !Array.isArray(secret) ||
      secret.length !== 32 ||
      !secret.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    )
      throw new Error('Invalid platform secret');
    bytes = new Uint8Array(secret);
    return await use(bytes);
  } finally {
    bytes?.fill(0);
    if (Array.isArray(secret)) secret.fill(0);
  }
}
