import { md5 } from '@noble/hashes/legacy.js';
import {
  check,
  decodeBase64,
  LegacyWalletError,
  object,
  parseJson,
  subtleCrypto,
} from './format.js';

const WALLET_SALT = 'paxeer_wallet_salt_2024';
const ITERATIONS = 10_000;

async function pbkdf2(
  password: string,
  salt: string,
  length: number
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = subtleCrypto();
  const bytes = new TextEncoder().encode(password);
  try {
    const key = await subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(
      await subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: new TextEncoder().encode(salt),
          iterations: ITERATIONS,
          hash: 'SHA-256',
        },
        key,
        length
      )
    );
  } finally {
    bytes.fill(0);
  }
}

export async function verifyCryptoJsPin(pin: string, raw: string | null): Promise<void> {
  const record = object(parseJson(raw));
  check(typeof record.salt === 'string' && record.salt.length > 0 && record.salt.length <= 1024);
  check(typeof record.hash === 'string' && /^[0-9a-f]{128}$/.test(record.hash));
  const expected = Uint8Array.from(record.hash.match(/../g)!, (byte) => Number.parseInt(byte, 16));
  const candidate = await pbkdf2(pin, record.salt, 512);
  try {
    let difference = 0;
    for (let i = 0; i < candidate.length; i++) difference |= candidate[i]! ^ expected[i]!;
    if (difference !== 0) throw new LegacyWalletError('WRONG_PIN');
  } finally {
    candidate.fill(0);
    expected.fill(0);
  }
}

export async function cryptoJsPassword(pin: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await pbkdf2(pin, WALLET_SALT, 256);
  // CryptoJS passes the hexadecimal PBKDF2 result to its passphrase AES API.
  const password = new Uint8Array(bytes.length * 2);
  const hex = '0123456789abcdef';
  try {
    for (let i = 0; i < bytes.length; i++) {
      password[i * 2] = hex.charCodeAt(bytes[i]! >>> 4);
      password[i * 2 + 1] = hex.charCodeAt(bytes[i]! & 15);
    }
    return password;
  } finally {
    bytes.fill(0);
  }
}

export async function decryptCryptoJsSecret(
  password: Uint8Array,
  value: unknown
): Promise<Uint8Array<ArrayBuffer>> {
  const encoded = decodeBase64(value);
  check(encoded.length >= 32 && (encoded.length - 16) % 16 === 0);
  check(new TextDecoder().decode(encoded.subarray(0, 8)) === 'Salted__');
  const salt = encoded.subarray(8, 16);
  const material = new Uint8Array(48);
  let previous: Uint8Array = new Uint8Array();
  try {
    // OpenSSL EVP_BytesToKey: MD5, one round, 32 key bytes and 16 IV bytes.
    for (let offset = 0; offset < material.length; offset += 16) {
      const input = new Uint8Array(previous.length + password.length + salt.length);
      input.set(previous);
      input.set(password, previous.length);
      input.set(salt, previous.length + password.length);
      previous.fill(0);
      try {
        previous = md5(input);
      } finally {
        input.fill(0);
      }
      material.set(previous, offset);
    }
    const subtle = subtleCrypto();
    const key = await subtle.importKey('raw', material.subarray(0, 32), 'AES-CBC', false, [
      'decrypt',
    ]);
    try {
      return new Uint8Array(
        await subtle.decrypt(
          { name: 'AES-CBC', iv: material.subarray(32) },
          key,
          encoded.subarray(16)
        )
      );
    } catch {
      throw new LegacyWalletError('CORRUPT_RECORD');
    }
  } finally {
    material.fill(0);
    previous.fill(0);
  }
}
