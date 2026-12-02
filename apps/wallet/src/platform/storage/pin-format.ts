import { defineStorageRepository } from './registry';

const pinFormatRepository = defineStorageRepository<'six' | null>({
  id: 'pin-format',
  key: 'paxport:v1:pin-format',
  owner: 'local-wallet',
  schema: 'The literal six',
  version: 1,
  area: 'local',
  sensitivity: 'security-relevant',
  retention: 'Until the device PIN changes, the wallet is removed, reset or uninstall',
  quotaBytes: 256,
  migration: 'No legacy record; absent records use free entry',
  resetOn: ['reset', 'uninstall'],
  corruption: 'reset-and-signal',
  prohibitedData: ['mnemonic', 'private key', 'unlock secret', 'authentication credential'],
  fallback: () => null,
  parse(value) {
    if (value !== 'six') throw new TypeError('Invalid PIN format marker');
    return value;
  },
});

let cleared = false;
let removalFailed = false;

export function readPinFormat(): 'six' | 'free' {
  if (cleared || removalFailed) return 'free';
  try {
    return pinFormatRepository.read() === 'six' ? 'six' : 'free';
  } catch {
    clearPinFormat();
    return 'free';
  }
}

export function markPinFormatSix(): void {
  try {
    pinFormatRepository.write('six');
    cleared = false;
  } catch {
    clearPinFormat();
  }
}

export function clearPinFormat(): void {
  cleared = true;
  try {
    pinFormatRepository.remove();
  } catch {
    removalFailed = true;
  }
}
