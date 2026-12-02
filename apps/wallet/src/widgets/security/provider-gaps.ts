/**
 * Functions the Security pages need that the wallet provider does not expose yet. Each throws
 * `ProviderGapError`; the pages show the state "not available on this device yet" for it. When the provider
 * gains the function, replace the body here (one place) and nothing else changes.
 */

export type ProviderGap = 'devicePasskeySupport';

export class ProviderGapError extends Error {
  readonly code = 'NOT_AVAILABLE' as const;

  constructor(readonly gap: ProviderGap) {
    super(`${gap} is not available yet`);
    this.name = 'ProviderGapError';
  }
}

export function isProviderGap(error: unknown): error is ProviderGapError {
  return error instanceof ProviderGapError;
}

/**
 * Whether this device and browser can create a passkey for the self-custody wallet (true), cannot (false).
 * Needed beside `localState.hasPasskey` so the Passkey switch is offered only where it can work.
 */
export async function devicePasskeySupport(): Promise<boolean> {
  throw new ProviderGapError('devicePasskeySupport');
}
