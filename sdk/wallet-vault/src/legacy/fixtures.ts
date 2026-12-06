import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { md5 } from '@noble/hashes/legacy.js';
import { computeAddress, hexlify } from 'ethers';
import type {
  AeadEnvelopeV1,
  LegacyCryptoJsAccount,
  LegacyCryptoJsRecord,
  LegacyVaultRecord,
  LegacyVaultStorageRecord,
  PasswordKeySlotV1,
  WalletPayloadV2,
} from './format.js';

export const FIXTURE_PIN = '593827';
export const FIXTURE_PHRASE = 'test test test test test test test test test test test junk';
export const FIXTURE_KEY = `0x${'0'.repeat(63)}1`;
export const FIXTURE_SECOND_KEY = `0x${'0'.repeat(63)}2`;
export const FIXTURE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
export const FIXTURE_DERIVED_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const VAULT_ID = '12345678-1234-4234-8234-123456789abc';
const ACCOUNT_ID = '12345678-1234-4234-8234-123456789abd';
const CREATED_AT = 1_740_000_000_000;

function base64(bytes: Uint8Array, url = false): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary);
  return url ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : encoded;
}

function random(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

function associatedData(purpose: string, slot = ''): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    `paxport.wallet|schema=2|vault=${VAULT_ID}|purpose=${purpose}|slot=${slot}`
  );
}

async function encryptGcm(key: CryptoKey, value: string, purpose: string): Promise<AeadEnvelopeV1> {
  const iv = random(12);
  const bytes = new TextEncoder().encode(value);
  try {
    const encrypted = await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: associatedData(purpose),
        tagLength: 128,
      },
      key,
      bytes
    );
    return {
      version: 1,
      algorithm: 'AES-256-GCM',
      iv: base64(iv, true),
      ciphertext: base64(new Uint8Array(encrypted), true),
    };
  } finally {
    bytes.fill(0);
  }
}

export function fixturePayload(kind: 'phrase' | 'key' | 'mixed' = 'phrase'): WalletPayloadV2 {
  if (kind === 'mixed') {
    const phrase = fixturePayload();
    const imported = fixturePayload('key').accounts[0]!;
    const seed = mnemonicToSeedSync(FIXTURE_PHRASE);
    const root = HDKey.fromMasterSeed(seed);
    seed.fill(0);
    const child = root.derive("m/44'/60'/0'/0/3");
    try {
      return {
        ...phrase,
        accounts: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            kind: 'derived',
            name: 'Daily',
            address: computeAddress(hexlify(child.publicKey!)),
            derivationPath: "m/44'/60'/0'/0/3",
            accountIndex: 3,
          },
          { ...imported, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Savings' },
          phrase.accounts[0]!,
          {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            kind: 'imported',
            name: 'Spare',
            address: computeAddress(FIXTURE_SECOND_KEY),
            privateKey: FIXTURE_SECOND_KEY,
          },
        ],
        activeAccountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        nextAccountIndex: 7,
      };
    } finally {
      child.wipePrivateData();
      root.wipePrivateData();
    }
  }
  return {
    schema: 2,
    mnemonic: FIXTURE_PHRASE,
    derivation: { curve: 'secp256k1', standard: 'bip44', basePath: "m/44'/60'/0'/0" },
    accounts:
      kind === 'phrase'
        ? [
            {
              id: ACCOUNT_ID,
              kind: 'derived',
              name: 'Account 1',
              address: FIXTURE_DERIVED_ADDRESS,
              derivationPath: "m/44'/60'/0'/0/0",
              accountIndex: 0,
            },
          ]
        : [
            {
              id: ACCOUNT_ID,
              kind: 'imported',
              name: 'Imported account',
              address: FIXTURE_ADDRESS,
              privateKey: FIXTURE_KEY,
            },
          ],
    activeAccountId: ACCOUNT_ID,
    nextAccountIndex: kind === 'phrase' ? 1 : 0,
    createdAt: CREATED_AT,
  };
}

export async function buildLegacyVaultFixture(
  options: {
    pin?: string;
    kind?: 'phrase' | 'key' | 'mixed';
    iterations?: number;
    payload?: WalletPayloadV2;
    passwords?: readonly string[];
    verifier?: string;
  } = {}
): Promise<LegacyVaultRecord & { readonly value: LegacyVaultStorageRecord }> {
  const subtle = globalThis.crypto.subtle;
  const raw = random(32);
  let key: CryptoKey;
  try {
    key = await subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
  const keySlots: PasswordKeySlotV1[] = [];
  for (const [index, password] of (options.passwords ?? [options.pin ?? FIXTURE_PIN]).entries()) {
    const id = `12345678-1234-4234-8234-${(index + 1).toString(16).padStart(12, '0')}`;
    const salt = random(32);
    const iterations = options.iterations ?? 600_000;
    const bytes = new TextEncoder().encode(password);
    let base: CryptoKey;
    try {
      base = await subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    } finally {
      bytes.fill(0);
    }
    const kek = await subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['wrapKey']
    );
    const iv = random(12);
    const wrapped = await subtle.wrapKey('raw', key, kek, {
      name: 'AES-GCM',
      iv,
      additionalData: associatedData('key-wrap', id),
      tagLength: 128,
    });
    keySlots.push({
      version: 1,
      id,
      type: 'password',
      createdAt: CREATED_AT,
      kdf: { algorithm: 'PBKDF2-HMAC-SHA-256', salt: base64(salt, true), iterations },
      wrappedVaultKey: {
        version: 1,
        algorithm: 'AES-256-GCM',
        iv: base64(iv, true),
        ciphertext: base64(new Uint8Array(wrapped), true),
      },
    });
  }
  const payload = options.payload ?? fixturePayload(options.kind);
  const manifest = {
    schema: 2 as const,
    vaultId: VAULT_ID,
    revision: 1,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    keySlots,
    verifier: await encryptGcm(
      key,
      options.verifier ?? 'paxport-vault-verifier-v2',
      'vault-verifier'
    ),
    payload: await encryptGcm(key, JSON.stringify(payload), 'vault-payload'),
  };
  return {
    kind: 'vault',
    namespace: 'paxport-wallet-v2',
    value: {
      namespace: 'paxport-wallet-v2',
      kind: 'vault',
      vaultId: VAULT_ID,
      revision: 1,
      manifest,
    },
  };
}

async function pbkdfHex(pin: string, salt: string, length: number): Promise<string> {
  const bytes = new TextEncoder().encode(pin);
  try {
    const key = await globalThis.crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, [
      'deriveBits',
    ]);
    const derived = new Uint8Array(
      await globalThis.crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: new TextEncoder().encode(salt),
          iterations: 10_000,
        },
        key,
        length
      )
    );
    try {
      return Array.from(derived, (byte) => byte.toString(16).padStart(2, '0')).join('');
    } finally {
      derived.fill(0);
    }
  } finally {
    bytes.fill(0);
  }
}

/** CryptoJS PBKDF2 followed by its salted AES passphrase formatter. */
export async function encryptCryptoJsFixture(
  pin: string,
  plaintext: string,
  salt = random(8)
): Promise<string> {
  const password = new TextEncoder().encode(await pbkdfHex(pin, 'paxeer_wallet_salt_2024', 256));
  const blocks: Uint8Array[] = [];
  const material = new Uint8Array(48);
  const bytes = new TextEncoder().encode(plaintext);
  try {
    for (let index = 0; index < 3; index++) {
      const previous = blocks[index - 1] ?? new Uint8Array();
      const input = new Uint8Array([...previous, ...password, ...salt]);
      try {
        blocks.push(md5(input));
      } finally {
        input.fill(0);
      }
      material.set(blocks[index]!, index * 16);
    }
    const subtle = globalThis.crypto.subtle;
    const key = await subtle.importKey('raw', material.subarray(0, 32), 'AES-CBC', false, [
      'encrypt',
    ]);
    const encrypted = new Uint8Array(
      await subtle.encrypt({ name: 'AES-CBC', iv: material.subarray(32) }, key, bytes)
    );
    return base64(new Uint8Array([...new TextEncoder().encode('Salted__'), ...salt, ...encrypted]));
  } finally {
    password.fill(0);
    material.fill(0);
    bytes.fill(0);
    for (const block of blocks) block.fill(0);
  }
}

export async function buildCryptoJsFixture(
  options: {
    pin?: string;
    kind?: 'phrase' | 'key' | 'mixed';
    mnemonic?: string;
  } = {}
): Promise<LegacyCryptoJsRecord> {
  const pin = options.pin ?? FIXTURE_PIN;
  const mnemonic = options.mnemonic ?? FIXTURE_PHRASE;
  const pinSalt = '00112233445566778899aabbccddeeff';
  const payload = fixturePayload(options.kind);
  const accounts: LegacyCryptoJsAccount[] = [];
  for (const account of payload.accounts) {
    let privateKey: string;
    let accountAddress = account.address;
    if (account.kind === 'imported') {
      privateKey = account.privateKey;
    } else {
      const seed = mnemonicToSeedSync(mnemonic.trim().toLowerCase().replace(/\s+/g, ' '));
      const root = HDKey.fromMasterSeed(seed);
      seed.fill(0);
      const child = root.derive(account.derivationPath);
      try {
        privateKey = hexlify(child.privateKey!);
        accountAddress = computeAddress(hexlify(child.publicKey!));
      } finally {
        child.wipePrivateData();
        root.wipePrivateData();
      }
    }
    accounts.push({
      address: accountAddress,
      name: account.name,
      privateKey: await encryptCryptoJsFixture(pin, privateKey),
      derivationPath: account.kind === 'imported' ? 'imported' : account.derivationPath,
      accountIndex: account.kind === 'imported' ? -1 : account.accountIndex,
    });
  }
  return {
    kind: 'cryptojs',
    activeAddress:
      accounts[payload.accounts.findIndex((account) => account.id === payload.activeAccountId)]!
        .address,
    pin: JSON.stringify({ salt: pinSalt, hash: await pbkdfHex(pin, pinSalt, 512) }),
    wallet: JSON.stringify({
      encryptedMnemonic: await encryptCryptoJsFixture(pin, mnemonic),
      accounts,
      nextAccountIndex: payload.nextAccountIndex,
    }),
  };
}

// Generated once with crypto-js 4.2.0, independently of these fixture builders.
// PBKDF2 uses its default SHA-256 hasher (10,000 rounds, keySize 8/16 words).
// AES.encrypt uses explicit 8-byte salts and the hexadecimal wallet key as a password.
export const CRYPTOJS_KNOWN_ANSWER: LegacyCryptoJsRecord = {
  kind: 'cryptojs',
  activeAddress: FIXTURE_ADDRESS,
  pin: '{"salt":"00112233445566778899aabbccddeeff","hash":"4d8f404118d5864aa00367f8f2acc43ec6609716fc08adfde4fbad13b882d9117d2b225a9f2c4c97ffe6cce76c5305c1cc630c6f044d201589bbfa36eca26fa8"}',
  wallet: JSON.stringify({
    encryptedMnemonic:
      'U2FsdGVkX18BAgMEBQYHCAw0dPAtEOrnCXjJ88gkZs4Efqwh/zIUfyJnug1XJAGFrJoInfcuxQ0GIJWp7qindEX79dORHkNVreB7XCed3mo=',
    accounts: [
      {
        address: FIXTURE_DERIVED_ADDRESS,
        name: 'Daily',
        derivationPath: "m/44'/60'/0'/0/0",
        accountIndex: 0,
        privateKey:
          'U2FsdGVkX18REhMUFRYXGLc1QRcb/7che5rlFHmRYctxLMejZxzEylIL7eMoeOdzjD6S7kztLmGdCieiagWwDKX2XBVRJe2yEfTKXIkVD2/VFulm59I3N03eCVx2XJ1y',
      },
      {
        address: FIXTURE_ADDRESS,
        name: 'Savings',
        derivationPath: 'imported',
        accountIndex: -1,
        privateKey:
          'U2FsdGVkX18hIiMkJSYnKEOoKzN8t1+rabw2FUaROmG0AoImTHE96cBH95OiSDzPXyok4cvvrOW+gH9I/Zi8nTlywcULP21vLN+0hGxKRBdY3yCsO/nKKMHyEvOgE/fH',
      },
      {
        address: '0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF',
        name: 'Spare',
        derivationPath: '',
        accountIndex: -1,
        privateKey:
          'U2FsdGVkX18xMjM0NTY3OH6WX+zW7BX276oAQ+wNI/KXd3yFiV/0NXRmk8bFo42FlWhqYCM3v/uWGch9zbR/c/iUMmm7/+HL7uYt+pfgweQpH/OZH1Xcae9ab3qiUpm9',
      },
    ],
    nextAccountIndex: 7,
  }),
};
