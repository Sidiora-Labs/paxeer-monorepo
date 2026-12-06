export const LEGACY_DATABASE = 'paxport-wallet-v2';
export const LEGACY_STORE = 'vaults';
export const LEGACY_LOCAL_STORAGE_KEYS = [
  'paxeer_wallet_state',
  'paxeer_pin_hash',
  'paxeer_active_account',
  'paxeer_session',
  'paxeer_session_data',
  'paxeer_biometric',
  'paxeer_biometric_native',
] as const;
export const BASE_PATH = "m/44'/60'/0'/0";
export const MAX_RECORD_BYTES = 2 * 1024 * 1024;

export interface AeadEnvelopeV1 {
  readonly version: 1;
  readonly algorithm: 'AES-256-GCM';
  readonly iv: string;
  readonly ciphertext: string;
}

export interface PasswordKdfV1 {
  readonly algorithm: 'PBKDF2-HMAC-SHA-256';
  readonly salt: string;
  readonly iterations: number;
}

export interface PasswordKeySlotV1 {
  readonly version: 1;
  readonly id: string;
  readonly type: 'password';
  readonly kdf: PasswordKdfV1;
  readonly wrappedVaultKey: AeadEnvelopeV1;
  readonly createdAt: number;
}

export interface VaultManifestV2 {
  readonly schema: 2;
  readonly vaultId: string;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly keySlots: readonly PasswordKeySlotV1[];
  readonly verifier: AeadEnvelopeV1;
  readonly payload: AeadEnvelopeV1;
}

export type VaultAccountV2 = {
  readonly id: string;
  readonly address: string;
  readonly name: string;
} & (
  | { readonly kind: 'derived'; readonly derivationPath: string; readonly accountIndex: number }
  | { readonly kind: 'imported'; readonly privateKey: string }
);

export interface WalletPayloadV2 {
  readonly schema: 2;
  readonly mnemonic: string;
  readonly derivation: {
    readonly curve: 'secp256k1';
    readonly standard: 'bip44';
    readonly basePath: typeof BASE_PATH;
  };
  readonly accounts: readonly VaultAccountV2[];
  readonly activeAccountId: string | null;
  readonly nextAccountIndex: number;
  readonly createdAt: number;
}

// Version 1 rows predate the kind discriminator and may lack a namespace.
export interface LegacyVaultStorageRecord {
  readonly namespace?: string;
  readonly kind?: 'vault';
  readonly vaultId: string;
  readonly revision: number;
  readonly manifest: VaultManifestV2;
}

export interface LegacyPinRecord {
  readonly hash: string;
  readonly salt: string;
}

export interface LegacyCryptoJsAccount {
  readonly address: string;
  readonly privateKey: string;
  readonly name: string;
  readonly derivationPath: string;
  readonly accountIndex: number;
}

export interface LegacyCryptoJsWalletState {
  readonly encryptedMnemonic: string;
  readonly accounts: readonly LegacyCryptoJsAccount[];
  readonly nextAccountIndex: number;
}

export interface LegacyVaultRecord {
  readonly kind: 'vault';
  readonly namespace: string;
  readonly value: unknown;
}

export interface LegacyCryptoJsRecord {
  readonly kind: 'cryptojs';
  readonly wallet: string | null;
  readonly pin: string | null;
  readonly activeAddress: string | null;
}

export type LegacyWalletRecord = LegacyVaultRecord | LegacyCryptoJsRecord;

export type LegacyAccount =
  | { readonly kind: 'derived'; readonly index: number; readonly name: string }
  | { readonly kind: 'imported'; readonly bytes: Uint8Array; readonly name: string };

/** Returned entropy and key bytes belong to the caller; dispose them after migration. */
export interface LegacyWallet {
  readonly entropy?: Uint8Array;
  readonly accounts: readonly LegacyAccount[];
  readonly nextAccountIndex?: number;
}

export type LegacySecret = LegacyWallet;

export type LegacyWalletErrorCode =
  | 'WRONG_PIN'
  | 'CORRUPT_RECORD'
  | 'UNSUPPORTED_VERSION'
  | 'STORAGE_UNAVAILABLE'
  | 'CRYPTO_UNAVAILABLE'
  | 'ACCOUNT_NOT_FOUND';

export class LegacyWalletError extends Error {
  override readonly name = 'LegacyWalletError';
  constructor(readonly code: LegacyWalletErrorCode) {
    const messages: Record<LegacyWalletErrorCode, string> = {
      WRONG_PIN: 'The old PIN or passphrase did not unlock this wallet.',
      CORRUPT_RECORD: 'The old wallet record is damaged or incomplete.',
      UNSUPPORTED_VERSION: 'This old wallet version is not supported.',
      STORAGE_UNAVAILABLE: 'The old wallet storage could not be read.',
      CRYPTO_UNAVAILABLE: 'Web Crypto is unavailable.',
      ACCOUNT_NOT_FOUND: 'The selected account is not in this old wallet.',
    };
    super(messages[code]);
  }
}

export interface LegacyWalletEnvironment {
  readonly indexedDB?: Pick<IDBFactory, 'open'> & Partial<Pick<IDBFactory, 'databases'>>;
  readonly localStorage?: Pick<Storage, 'getItem'>;
}

export interface LegacyWalletDiscovery {
  readonly records: readonly LegacyWalletRecord[];
  readonly database: { readonly exists: boolean; readonly version: number | null };
  /** Includes session and throttle namespaces, without exposing their key material. */
  readonly namespaces: readonly string[];
  readonly localStorageKeys: readonly string[];
  readonly issues: readonly {
    readonly source: 'indexedDB' | 'localStorage';
    readonly code: 'STORAGE_UNAVAILABLE' | 'CORRUPT_RECORD';
  }[];
}

export function check(condition: unknown): asserts condition {
  if (!condition) throw new LegacyWalletError('CORRUPT_RECORD');
}

export function object(value: unknown): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

export function fields(value: Record<string, unknown>, names: readonly string[]): void {
  check(Object.keys(value).every((key) => names.includes(key)));
}

export function integer(value: unknown, min = 0, max = 2_147_483_647): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}

export function timestamp(value: unknown): number {
  return integer(value, 1_700_000_000_000, 32_503_680_000_000);
}

export function uuid(value: unknown): string {
  check(
    typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
  return value;
}

export function parseJson(value: unknown): unknown {
  check(typeof value === 'string' && value.length <= MAX_RECORD_BYTES);
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function encodeBase64Url(bytes: Uint8Array): string {
  return encodeBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64(
  value: unknown,
  url = false,
  max = MAX_RECORD_BYTES + 16
): Uint8Array<ArrayBuffer> {
  check(typeof value === 'string' && value.length <= Math.ceil((max * 4) / 3) + 4);
  check(
    url
      ? /^[A-Za-z0-9_-]*$/.test(value)
      : /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  );
  try {
    const binary = atob(url ? value.replace(/-/g, '+').replace(/_/g, '/') : value);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    check(bytes.length <= max && (url ? encodeBase64Url(bytes) : encodeBase64(bytes)) === value);
    return bytes;
  } catch {
    throw new LegacyWalletError('CORRUPT_RECORD');
  }
}

function envelope(value: unknown): AeadEnvelopeV1 {
  const raw = object(value);
  fields(raw, ['version', 'algorithm', 'iv', 'ciphertext']);
  check(raw.version === 1 && raw.algorithm === 'AES-256-GCM');
  check(decodeBase64(raw.iv, true, 12).length === 12);
  check(decodeBase64(raw.ciphertext, true).length >= 16);
  return {
    version: 1,
    algorithm: 'AES-256-GCM',
    iv: raw.iv as string,
    ciphertext: raw.ciphertext as string,
  };
}

export function readManifest(value: unknown): VaultManifestV2 {
  const row = object(value);
  const raw = object(row.manifest);
  if (typeof raw.schema === 'number' && raw.schema > 2)
    throw new LegacyWalletError('UNSUPPORTED_VERSION');
  check(raw.schema === 2);
  check(row.kind === undefined || row.kind === 'vault');
  check(row.namespace === undefined || typeof row.namespace === 'string');
  fields(raw, [
    'schema',
    'vaultId',
    'revision',
    'createdAt',
    'updatedAt',
    'keySlots',
    'verifier',
    'payload',
  ]);
  const vaultId = uuid(raw.vaultId);
  const revision = integer(raw.revision);
  check(row.vaultId === vaultId && row.revision === revision);
  const createdAt = timestamp(raw.createdAt);
  const updatedAt = timestamp(raw.updatedAt);
  check(updatedAt >= createdAt);
  check(Array.isArray(raw.keySlots) && raw.keySlots.length > 0 && raw.keySlots.length <= 16);
  const ids = new Set<string>();
  const keySlots = raw.keySlots.map((value): PasswordKeySlotV1 => {
    const slot = object(value);
    fields(slot, ['version', 'id', 'type', 'kdf', 'wrappedVaultKey', 'createdAt']);
    check(slot.version === 1 && slot.type === 'password');
    const id = uuid(slot.id);
    check(!ids.has(id));
    ids.add(id);
    const kdf = object(slot.kdf);
    fields(kdf, ['algorithm', 'salt', 'iterations']);
    check(kdf.algorithm === 'PBKDF2-HMAC-SHA-256');
    check(decodeBase64(kdf.salt, true, 1024).length >= 16);
    const iterations = integer(kdf.iterations, 600_000, 100_000_000);
    const wrappedVaultKey = envelope(slot.wrappedVaultKey);
    check(decodeBase64(wrappedVaultKey.ciphertext, true).length === 48);
    return {
      version: 1,
      id,
      type: 'password',
      createdAt: timestamp(slot.createdAt),
      kdf: { algorithm: 'PBKDF2-HMAC-SHA-256', salt: kdf.salt as string, iterations },
      wrappedVaultKey,
    };
  });
  return {
    schema: 2,
    vaultId,
    revision,
    createdAt,
    updatedAt,
    keySlots,
    verifier: envelope(raw.verifier),
    payload: envelope(raw.payload),
  };
}

export function subtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new LegacyWalletError('CRYPTO_UNAVAILABLE');
  return subtle;
}
