/**
 * Functional gaps of the setup flows: what the wallet provider does not offer yet. Each one throws
 * `NotAvailableError`; the flows show it as "not available on this device yet" or fall back as noted.
 * The owner of the provider replaces a body here with the real call; no secret logic lives in this file.
 */

export class NotAvailableError extends Error {
  readonly code = 'NOT_AVAILABLE';

  constructor(readonly gap: string) {
    super('not available on this device yet');
  }
}

// No gap is open at present: the device-PIN step uses the lock module's 6-to-12 entry, so the length of the
// device PIN is not needed. A new gap goes here as `export async function name(...): Promise<T>` throwing
// `new NotAvailableError('name')`.
