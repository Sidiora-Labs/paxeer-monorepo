import { HDKey } from '@scure/bip32';
import { mnemonicToEntropy, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { computeAddress, getAddress, hexlify } from 'ethers';
import {
  BASE_PATH,
  check,
  decodeBase64,
  fields,
  integer,
  LegacyWalletError,
  object,
  parseJson,
  readManifest,
  subtleCrypto,
  timestamp,
  uuid,
  type AeadEnvelopeV1,
  type LegacyCryptoJsRecord,
  type LegacyWallet,
  type LegacyAccount,
  type LegacyVaultRecord,
  type LegacyWalletRecord,
  type PasswordKeySlotV1,
  type VaultAccountV2,
  type VaultManifestV2,
} from './format.js';
import { cryptoJsPassword, decryptCryptoJsSecret, verifyCryptoJsPin } from './cryptojs.js';

function aad(vaultId: string, purpose: string, slotId = ''): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    `paxport.wallet|schema=2|vault=${vaultId}|purpose=${purpose}|slot=${slotId}`
  );
}

async function passwordKey(pin: string, slot: PasswordKeySlotV1): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  const bytes = new TextEncoder().encode(pin);
  let base: CryptoKey;
  try {
    base = await subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
  } finally {
    bytes.fill(0);
  }
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: decodeBase64(slot.kdf.salt, true),
      iterations: slot.kdf.iterations,
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['unwrapKey']
  );
}

async function vaultKey(manifest: VaultManifestV2, pin: string): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  for (const slot of manifest.keySlots) {
    const key = await passwordKey(pin, slot);
    try {
      return await subtle.unwrapKey(
        'raw',
        decodeBase64(slot.wrappedVaultKey.ciphertext, true),
        key,
        {
          name: 'AES-GCM',
          iv: decodeBase64(slot.wrappedVaultKey.iv, true),
          tagLength: 128,
          additionalData: aad(manifest.vaultId, 'key-wrap', slot.id),
        },
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );
    } catch {
      /* An interrupted PIN change can leave more than one password slot. */
    }
  }
  // An altered key-wrap tag is indistinguishable from an incorrect PIN.
  throw new LegacyWalletError('WRONG_PIN');
}

async function decrypt(
  key: CryptoKey,
  envelope: AeadEnvelopeV1,
  vaultId: string,
  purpose: string
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(
      await subtleCrypto().decrypt(
        {
          name: 'AES-GCM',
          iv: decodeBase64(envelope.iv, true),
          tagLength: 128,
          additionalData: aad(vaultId, purpose),
        },
        key,
        decodeBase64(envelope.ciphertext, true)
      )
    );
  } catch (error) {
    if (error instanceof LegacyWalletError) throw error;
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

function text(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

function address(value: unknown, canonical: boolean): string {
  check(typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value));
  try {
    const checked = getAddress(value);
    check(!canonical || checked === value);
    return checked;
  } catch {
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

function keyBytes(value: unknown, expectedAddress: string): Uint8Array<ArrayBuffer> {
  check(typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value));
  const bytes = Uint8Array.from(value.slice(2).match(/../g)!, (byte) => Number.parseInt(byte, 16));
  try {
    check(computeAddress(hexlify(secp256k1.getPublicKey(bytes, false))) === expectedAddress);
    return bytes;
  } catch {
    bytes.fill(0);
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

function accountName(value: unknown): string {
  check(typeof value === 'string' && value.length > 0 && value.length <= 128);
  check(value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
  return value;
}

function parseAccount(value: unknown): VaultAccountV2 {
  const raw = object(value);
  const id = uuid(raw.id);
  const checkedAddress = address(raw.address, true);
  const name = accountName(raw.name);
  if (raw.kind === 'imported') {
    fields(raw, ['id', 'kind', 'address', 'name', 'privateKey']);
    check(typeof raw.privateKey === 'string');
    return { id, kind: 'imported', address: checkedAddress, name, privateKey: raw.privateKey };
  }
  check(raw.kind === 'derived');
  fields(raw, ['id', 'kind', 'address', 'name', 'derivationPath', 'accountIndex']);
  const accountIndex = integer(raw.accountIndex);
  check(raw.derivationPath === `${BASE_PATH}/${accountIndex}`);
  return {
    id,
    kind: 'derived',
    address: checkedAddress,
    name,
    accountIndex,
    derivationPath: raw.derivationPath,
  };
}

function recover(
  mnemonic: string,
  accounts: readonly VaultAccountV2[],
  nextAccountIndex: number,
  activeId: string | null
): LegacyWallet {
  check(mnemonic === mnemonic.trim().toLowerCase().replace(/\s+/g, ' '));
  let entropy: Uint8Array;
  try {
    entropy = mnemonicToEntropy(mnemonic, wordlist);
  } catch {
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
  let root: HDKey | undefined;
  const recovered: LegacyAccount[] = [];
  let complete = false;
  try {
    const ids = new Set<string>();
    const addresses = new Set<string>();
    const indexes = new Set<number>();
    if (accounts.some((account) => account.kind === 'derived')) {
      const seed = mnemonicToSeedSync(mnemonic);
      try {
        root = HDKey.fromMasterSeed(seed);
      } finally {
        seed.fill(0);
      }
    }
    for (const account of accounts) {
      check(!ids.has(account.id) && !addresses.has(account.address.toLowerCase()));
      ids.add(account.id);
      addresses.add(account.address.toLowerCase());
      if (account.kind === 'derived') {
        check(!indexes.has(account.accountIndex) && nextAccountIndex > account.accountIndex);
        indexes.add(account.accountIndex);
        const child = root!.derive(account.derivationPath);
        try {
          check(child.publicKey && computeAddress(hexlify(child.publicKey)) === account.address);
        } finally {
          child.wipePrivateData();
        }
        recovered.push({ kind: 'derived', index: account.accountIndex, name: account.name });
      } else {
        const bytes = keyBytes(account.privateKey, account.address);
        recovered.push({ kind: 'imported', bytes, name: account.name });
      }
    }
    check(activeId === null ? accounts.length === 0 : ids.has(activeId));
    complete = true;
    return { entropy, accounts: recovered, nextAccountIndex };
  } finally {
    root?.wipePrivateData();
    if (!complete) disposeLegacySecret({ entropy, accounts: recovered });
  }
}

async function openVault(record: LegacyVaultRecord, pin: string): Promise<LegacyWallet> {
  const manifest = readManifest(record.value);
  const key = await vaultKey(manifest, pin);
  const verifier = await decrypt(key, manifest.verifier, manifest.vaultId, 'vault-verifier');
  try {
    const expected = 'paxport-vault-verifier-v2';
    check(
      verifier.length === expected.length &&
        verifier.every((byte, index) => byte === expected.charCodeAt(index))
    );
  } finally {
    verifier.fill(0);
  }
  const bytes = await decrypt(key, manifest.payload, manifest.vaultId, 'vault-payload');
  try {
    const payload = object(parseJson(text(bytes)));
    if (typeof payload.schema === 'number' && payload.schema > 2)
      throw new LegacyWalletError('UNSUPPORTED_VERSION');
    check(payload.schema === 2);
    fields(payload, [
      'schema',
      'mnemonic',
      'derivation',
      'accounts',
      'activeAccountId',
      'nextAccountIndex',
      'createdAt',
    ]);
    check(typeof payload.mnemonic === 'string');
    const derivation = object(payload.derivation);
    fields(derivation, ['curve', 'standard', 'basePath']);
    check(
      derivation.curve === 'secp256k1' &&
        derivation.standard === 'bip44' &&
        derivation.basePath === BASE_PATH
    );
    check(Array.isArray(payload.accounts) && payload.accounts.length <= 256);
    check(payload.activeAccountId === null || typeof payload.activeAccountId === 'string');
    timestamp(payload.createdAt);
    return recover(
      payload.mnemonic,
      payload.accounts.map(parseAccount),
      integer(payload.nextAccountIndex),
      payload.activeAccountId
    );
  } finally {
    bytes.fill(0);
  }
}

async function openCryptoJs(record: LegacyCryptoJsRecord, pin: string): Promise<LegacyWallet> {
  const wallet = object(parseJson(record.wallet));
  check(typeof wallet.encryptedMnemonic === 'string');
  check(Array.isArray(wallet.accounts) && wallet.accounts.length <= 256);
  const nextAccountIndex = integer(wallet.nextAccountIndex);
  const activeAddress = record.activeAddress;
  await verifyCryptoJsPin(pin, record.pin);
  const password = await cryptoJsPassword(pin);
  try {
    const mnemonicBytes = await decryptCryptoJsSecret(password, wallet.encryptedMnemonic);
    let mnemonic: string;
    try {
      mnemonic = text(mnemonicBytes).trim().toLowerCase().replace(/\s+/g, ' ');
    } finally {
      mnemonicBytes.fill(0);
    }
    const accounts: VaultAccountV2[] = [];
    for (const value of wallet.accounts) {
      const raw = object(value);
      const checkedAddress = address(raw.address, false);
      check(typeof raw.name === 'string' && typeof raw.derivationPath === 'string');
      const name = accountName(raw.name.trim());
      const accountIndex = integer(raw.accountIndex, -1);
      const plaintext = await decryptCryptoJsSecret(password, raw.privateKey);
      let privateKey: string;
      try {
        privateKey = text(plaintext);
      } finally {
        plaintext.fill(0);
      }
      const bytes = keyBytes(privateKey, checkedAddress);
      bytes.fill(0);
      const id = checkedAddress.toLowerCase();
      if (raw.derivationPath === 'imported' || accountIndex === -1) {
        accounts.push({ id, kind: 'imported', address: checkedAddress, name, privateKey });
      } else {
        check(raw.derivationPath === `${BASE_PATH}/${accountIndex}`);
        accounts.push({
          id,
          kind: 'derived',
          address: checkedAddress,
          name,
          accountIndex,
          derivationPath: raw.derivationPath,
        });
      }
    }
    const activeId = activeAddress
      ? address(activeAddress, false).toLowerCase()
      : (accounts[0]?.id ?? null);
    return recover(mnemonic, accounts, nextAccountIndex, activeId);
  } finally {
    password.fill(0);
  }
}

export async function openLegacyWallet(
  record: LegacyWalletRecord,
  oldPin: string
): Promise<LegacyWallet> {
  try {
    check(typeof oldPin === 'string');
    const raw = object(record);
    if (raw.kind === 'vault') return await openVault(record as LegacyVaultRecord, oldPin);
    if (raw.kind === 'cryptojs') return await openCryptoJs(record as LegacyCryptoJsRecord, oldPin);
    throw new LegacyWalletError('CORRUPT_RECORD');
  } catch (error) {
    if (error instanceof LegacyWalletError) throw error;
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

export function disposeLegacySecret(wallet: LegacyWallet): void {
  wallet.entropy?.fill(0);
  for (const account of wallet.accounts) {
    if (account.kind === 'imported') account.bytes.fill(0);
  }
}

/** Use this scope when the migration consumer can finish before the promise resolves. */
export async function withLegacyWallet<T>(
  record: LegacyWalletRecord,
  oldPin: string,
  use: (wallet: LegacyWallet) => T | Promise<T>
): Promise<T> {
  const secret = await openLegacyWallet(record, oldPin);
  try {
    return await use(secret);
  } finally {
    disposeLegacySecret(secret);
  }
}
