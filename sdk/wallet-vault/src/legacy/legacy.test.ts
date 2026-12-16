import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import {
  disposeLegacySecret,
  findLegacyWallet,
  LEGACY_DATABASE,
  LEGACY_LOCAL_STORAGE_KEYS,
  LegacyWalletError,
  openLegacyWallet,
  withLegacyWallet,
  type LegacyCryptoJsRecord,
  type LegacyWallet,
  type LegacyWalletRecord,
  type LegacyVaultRecord,
  type LegacyVaultStorageRecord,
  type LegacyWalletEnvironment,
  type WalletPayloadV2,
} from './index.js';
import {
  buildCryptoJsFixture,
  buildLegacyVaultFixture,
  CRYPTOJS_KNOWN_ANSWER,
  encryptCryptoJsFixture,
  fixturePayload,
  FIXTURE_ADDRESS,
  FIXTURE_KEY,
  FIXTURE_SECOND_KEY,
  FIXTURE_PHRASE,
  FIXTURE_PIN,
} from './fixtures.js';

type VaultFixture = LegacyVaultRecord & { readonly value: LegacyVaultStorageRecord };
let phraseVault: VaultFixture;
let keyVault: VaultFixture;
let cryptoJs: LegacyCryptoJsRecord;
let cryptoJsKey: LegacyCryptoJsRecord;
let mixedVault: VaultFixture;
let mixedCryptoJs: LegacyCryptoJsRecord;

beforeAll(async () => {
  [phraseVault, keyVault, cryptoJs, cryptoJsKey, mixedVault, mixedCryptoJs] = await Promise.all([
    buildLegacyVaultFixture({ iterations: 734_521 }),
    buildLegacyVaultFixture({ kind: 'key' }),
    buildCryptoJsFixture(),
    buildCryptoJsFixture({ kind: 'key' }),
    buildLegacyVaultFixture({ kind: 'mixed' }),
    buildCryptoJsFixture({ kind: 'mixed' }),
  ]);
});

afterEach(() => vi.restoreAllMocks());

function expectPhrase(wallet: LegacyWallet): void {
  expect(wallet.entropy).toEqual(mnemonicToEntropy(FIXTURE_PHRASE, wordlist));
}

function expectKey(wallet: LegacyWallet): void {
  expectPhrase(wallet);
  expect(wallet.accounts).toEqual([
    { kind: 'imported', bytes: keyBytes(FIXTURE_KEY), name: 'Imported account' },
  ]);
  expect(wallet.nextAccountIndex).toBe(0);
}

function keyBytes(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex.slice(2), 'hex'));
}

function expectMixedWallet(wallet: LegacyWallet): void {
  expect(wallet).toEqual({
    entropy: mnemonicToEntropy(FIXTURE_PHRASE, wordlist),
    accounts: [
      { kind: 'derived', index: 3, name: 'Daily' },
      { kind: 'imported', bytes: keyBytes(FIXTURE_KEY), name: 'Savings' },
      { kind: 'derived', index: 0, name: 'Account 1' },
      { kind: 'imported', bytes: keyBytes(FIXTURE_SECOND_KEY), name: 'Spare' },
    ],
    nextAccountIndex: 7,
  });
}

function changeManifest(
  record: VaultFixture,
  change: (manifest: Record<string, any>) => void
): VaultFixture {
  const copy = structuredClone(record);
  change(copy.value.manifest);
  return copy;
}

class LocalStorageDouble {
  readonly getItem = vi.fn((key: string) => this.values.get(key) ?? null);
  readonly setItem = vi.fn(() => {
    throw new Error('Unexpected storage write');
  });
  readonly removeItem = vi.fn(() => {
    throw new Error('Unexpected storage deletion');
  });
  readonly clear = vi.fn(() => {
    throw new Error('Unexpected storage clear');
  });
  constructor(readonly values = new Map<string, string>()) {}
}

function localRecords(record: LegacyCryptoJsRecord): LocalStorageDouble {
  return new LocalStorageDouble(
    new Map([
      ['paxeer_wallet_state', record.wallet!],
      ['paxeer_pin_hash', record.pin!],
      ['paxeer_active_account', record.activeAddress!],
      ['paxeer_session', 'old session'],
      ['paxeer_session_data', 'old session data'],
      ['paxeer_biometric', 'old biometric'],
      ['paxeer_biometric_native', 'old native biometric'],
      ['unrelated', 'leave alone'],
    ])
  );
}

// Request and transaction completion are separate events, as in IndexedDB.
class IndexedDbDouble {
  readonly opens: Array<{ name: string; version: number | undefined }> = [];
  readonly modes: IDBTransactionMode[] = [];
  readonly close = vi.fn();
  readonly write = vi.fn(() => {
    throw new Error('Unexpected database write');
  });
  readonly abortUpgrade = vi.fn();
  created = 0;
  readAbort = false;
  blocked = false;
  lateSuccess: (() => void) | undefined;
  readonly factory: NonNullable<LegacyWalletEnvironment['indexedDB']>;

  constructor(
    readonly rows: unknown[],
    readonly version: number | null = 2,
    enumerate = true
  ) {
    const database = {
      version: version ?? 1,
      close: this.close,
      objectStoreNames: { contains: (name: string) => name === 'vaults' },
      createObjectStore: this.write,
      deleteObjectStore: this.write,
      transaction: (name: string, mode: IDBTransactionMode) => {
        expect(name).toBe('vaults');
        this.modes.push(mode);
        if (mode !== 'readonly') this.write();
        const transaction: any = {
          objectStore: (store: string) => {
            expect(store).toBe('vaults');
            return {
              put: this.write,
              add: this.write,
              delete: this.write,
              clear: this.write,
              getAll: () => {
                const request: any = {};
                queueMicrotask(() => {
                  request.result = structuredClone(this.rows);
                  request.onsuccess?.();
                  queueMicrotask(() => {
                    if (this.readAbort) transaction.onabort?.();
                    else transaction.oncomplete?.();
                  });
                });
                return request;
              },
            };
          },
        };
        return transaction;
      },
    };
    this.factory = {
      ...(enumerate
        ? {
            databases: async () => (version === null ? [] : [{ name: LEGACY_DATABASE, version }]),
          }
        : {}),
      open: ((name: string, requestedVersion?: number) => {
        this.opens.push({ name, version: requestedVersion });
        const request: any = { result: database };
        queueMicrotask(() => {
          if (this.blocked) {
            this.lateSuccess = () => request.onsuccess?.();
            request.onblocked?.();
          } else if (version === null) {
            let aborted = false;
            request.transaction = {
              abort: () => {
                aborted = true;
                this.abortUpgrade();
              },
            };
            request.onupgradeneeded?.({ oldVersion: 0 });
            if (aborted) queueMicrotask(() => request.onerror?.());
            else {
              this.created++;
              request.onsuccess?.();
            }
          } else request.onsuccess?.();
        });
        return request as IDBOpenDBRequest;
      }) as IDBFactory['open'],
    };
  }
}

describe('old vaults', () => {
  test('recovers phrase entropy using the stored per-device iteration count', async () => {
    const before = structuredClone(phraseVault);
    const secret = await openLegacyWallet(phraseVault, FIXTURE_PIN);
    try {
      expectPhrase(secret);
      expect(secret.accounts).toEqual([{ kind: 'derived', index: 0, name: 'Account 1' }]);
      expect(secret.nextAccountIndex).toBe(1);
    } finally {
      disposeLegacySecret(secret);
    }
    expect(phraseVault).toEqual(before);
    expect(phraseVault.value.manifest.keySlots[0]!.kdf.iterations).toBe(734_521);
  });

  test('recovers the phrase and imported key, including its leading zero bytes', async () => {
    await withLegacyWallet(keyVault, FIXTURE_PIN, expectKey);
  });

  test('recovers every account, name and derivation index with an imported active account', async () => {
    const before = structuredClone(mixedVault);
    await withLegacyWallet(mixedVault, FIXTURE_PIN, expectMixedWallet);
    expect(mixedVault).toEqual(before);
  });

  test('opens a vault created before any accounts were derived', async () => {
    const record = await buildLegacyVaultFixture({
      payload: {
        ...fixturePayload(),
        accounts: [],
        activeAccountId: null,
        nextAccountIndex: 0,
      },
    });
    await withLegacyWallet(record, FIXTURE_PIN, (wallet) => {
      expectPhrase(wallet);
      expect(wallet.accounts).toEqual([]);
      expect(wallet.nextAccountIndex).toBe(0);
    });
  });

  test('tries the later slot left by an interrupted PIN change', async () => {
    const record = await buildLegacyVaultFixture({ passwords: ['684729', FIXTURE_PIN] });
    await withLegacyWallet(record, FIXTURE_PIN, expectPhrase);
  });

  test('opens a passphrase vault through its password slot with the exact original password', async () => {
    const passphrase = '  an older wallet passphrase!  ';
    const record = await buildLegacyVaultFixture({ pin: passphrase, kind: 'mixed' });
    const indexedDB = new IndexedDbDouble([record.value]);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.records).toHaveLength(1);
    await withLegacyWallet(found.records[0]!, passphrase, expectMixedWallet);
    await expect(openLegacyWallet(record, passphrase.trim())).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
    expect(indexedDB.write).not.toHaveBeenCalled();
    expect(indexedDB.rows).toEqual([record.value]);
  });

  test('refuses a wrong PIN with a typed error and no record mutation', async () => {
    const before = structuredClone(keyVault);
    const error = await openLegacyWallet(keyVault, '111111').catch((error) => error);
    expect(error).toBeInstanceOf(LegacyWalletError);
    expect(error.code).toBe('WRONG_PIN');
    expect(error.message).not.toContain('111111');
    expect(keyVault).toEqual(before);
  });

  test.each(['payload', 'verifier'] as const)(
    'refuses a tampered %s after successful PIN authentication',
    async (field) => {
      const record = changeManifest(phraseVault, (manifest) => {
        const ciphertext = Buffer.from(manifest[field].ciphertext, 'base64url');
        ciphertext[0] = ciphertext[0]! ^ 1;
        manifest[field].ciphertext = ciphertext.toString('base64url');
      });
      await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
        code: 'CORRUPT_RECORD',
      });
    }
  );

  test('authenticates the envelope purpose, vault id and key-slot id', async () => {
    const swapped = changeManifest(phraseVault, (manifest) => {
      [manifest.verifier, manifest.payload] = [manifest.payload, manifest.verifier];
    });
    await expect(openLegacyWallet(swapped, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
    const wrongSlot = changeManifest(phraseVault, (manifest) => {
      manifest.keySlots[0].id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    });
    await expect(openLegacyWallet(wrongSlot, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
    const wrongVault = structuredClone(phraseVault) as any;
    wrongVault.value.vaultId = wrongVault.value.manifest.vaultId =
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await expect(openLegacyWallet(wrongVault, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
  });

  test.each([
    [
      'future schema',
      (m: any) => {
        m.schema = 3;
      },
      'UNSUPPORTED_VERSION',
    ],
    [
      'padded base64url',
      (m: any) => {
        m.payload.iv += '=';
      },
      'CORRUPT_RECORD',
    ],
    [
      'short IV',
      (m: any) => {
        m.payload.iv = 'AA';
      },
      'CORRUPT_RECORD',
    ],
    [
      'invalid iterations',
      (m: any) => {
        m.keySlots[0].kdf.iterations = 0;
      },
      'CORRUPT_RECORD',
    ],
    [
      'fractional iterations',
      (m: any) => {
        m.keySlots[0].kdf.iterations = 600000.5;
      },
      'CORRUPT_RECORD',
    ],
    [
      'unknown algorithm',
      (m: any) => {
        m.keySlots[0].kdf.algorithm = 'PBKDF2-SHA1';
      },
      'CORRUPT_RECORD',
    ],
    [
      'short salt',
      (m: any) => {
        m.keySlots[0].kdf.salt = 'AA';
      },
      'CORRUPT_RECORD',
    ],
    [
      'duplicate slots',
      (m: any) => {
        m.keySlots.push(m.keySlots[0]);
      },
      'CORRUPT_RECORD',
    ],
    [
      'revision mismatch',
      (m: any) => {
        m.revision++;
      },
      'CORRUPT_RECORD',
    ],
  ])('refuses %s before deriving a password key', async (_name, mutate, code) => {
    const derive = vi.spyOn(globalThis.crypto.subtle, 'deriveKey');
    await expect(
      openLegacyWallet(changeManifest(phraseVault, mutate), FIXTURE_PIN)
    ).rejects.toMatchObject({ code });
    expect(derive).not.toHaveBeenCalled();
  });

  test.each([
    [
      'wrong key address',
      (p: any) => {
        p.accounts[0].address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
      },
    ],
    [
      'zero private key',
      (p: any) => {
        p.accounts[0].privateKey = `0x${'0'.repeat(64)}`;
      },
    ],
    [
      'missing active account',
      (p: any) => {
        p.activeAccountId = null;
      },
    ],
    [
      'invalid phrase',
      (p: any) => {
        p.mnemonic = 'invalid phrase';
      },
    ],
    [
      'duplicate accounts',
      (p: any) => {
        p.accounts.push(p.accounts[0]);
      },
    ],
  ])('refuses authenticated payload with %s', async (_name, mutate) => {
    const payload = structuredClone(fixturePayload('key'));
    mutate(payload);
    const record = await buildLegacyVaultFixture({ payload });
    await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
  });

  test('refuses a derived address that does not belong to the phrase', async () => {
    const payload = fixturePayload();
    const record = await buildLegacyVaultFixture({
      payload: {
        ...payload,
        accounts: [{ ...payload.accounts[0]!, address: FIXTURE_ADDRESS }],
      },
    });
    await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
  });

  test('checks the decrypted verifier value', async () => {
    const record = await buildLegacyVaultFixture({ verifier: 'different verifier' });
    await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
  });

  test('refuses an active account that is missing from the payload', async () => {
    const record = await buildLegacyVaultFixture({
      payload: { ...fixturePayload(), activeAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    });
    await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
  });
});

describe('CryptoJS records', () => {
  test('recovers the phrase and an imported key from the old local-storage shapes', async () => {
    await withLegacyWallet(cryptoJs, FIXTURE_PIN, expectPhrase);
    await withLegacyWallet(cryptoJsKey, FIXTURE_PIN, expectKey);
    await withLegacyWallet(cryptoJsKey, FIXTURE_PIN, expectPhrase);
  });

  test('recovers the whole local-storage wallet regardless of the active account', async () => {
    const before = structuredClone(mixedCryptoJs);
    await withLegacyWallet(mixedCryptoJs, FIXTURE_PIN, expectMixedWallet);
    const wallet = JSON.parse(mixedCryptoJs.wallet!);
    await withLegacyWallet(
      { ...mixedCryptoJs, activeAddress: wallet.accounts[0].address },
      FIXTURE_PIN,
      expectMixedWallet
    );
    expect(mixedCryptoJs).toEqual(before);
  });

  test('accepts the exact legacy password for local-storage records', async () => {
    const passphrase = 'my old wallet passphrase';
    const record = await buildCryptoJsFixture({ pin: passphrase });
    await withLegacyWallet(record, passphrase, expectPhrase);
    await expect(openLegacyWallet(record, '593827')).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
  });

  test('opens a constant record produced by crypto-js 4.2.0', async () => {
    const before = structuredClone(CRYPTOJS_KNOWN_ANSWER);
    await withLegacyWallet(CRYPTOJS_KNOWN_ANSWER, FIXTURE_PIN, (wallet) => {
      expect(wallet).toEqual({
        entropy: mnemonicToEntropy(FIXTURE_PHRASE, wordlist),
        accounts: [
          { kind: 'derived', index: 0, name: 'Daily' },
          { kind: 'imported', bytes: keyBytes(FIXTURE_KEY), name: 'Savings' },
          { kind: 'imported', bytes: keyBytes(FIXTURE_SECOND_KEY), name: 'Spare' },
        ],
        nextAccountIndex: 7,
      });
    });
    await expect(openLegacyWallet(CRYPTOJS_KNOWN_ANSWER, '111111')).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
    expect(CRYPTOJS_KNOWN_ANSWER).toEqual(before);
  });

  test('normalizes the older mnemonic as the migration reader did', async () => {
    const record = await buildCryptoJsFixture({
      mnemonic: `  ${FIXTURE_PHRASE.toUpperCase().replaceAll(' ', '  ')}\n`,
    });
    await withLegacyWallet(record, FIXTURE_PIN, expectPhrase);
  });

  test('matches independent OpenSSL-format encryption and PIN derivation', async () => {
    const salt = Buffer.from('0102030405060708', 'hex');
    const password = Buffer.from(
      pbkdf2Sync(FIXTURE_PIN, 'paxeer_wallet_salt_2024', 10000, 32, 'sha256').toString('hex')
    );
    let block = Buffer.alloc(0);
    const blocks: Buffer[] = [];
    for (let i = 0; i < 3; i++) {
      block = createHash('md5')
        .update(Buffer.concat([block, password, salt]))
        .digest();
      blocks.push(block);
    }
    const derived = Buffer.concat(blocks);
    const cipher = createCipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32));
    const ciphertext = Buffer.concat([
      Buffer.from('Salted__'),
      salt,
      cipher.update(FIXTURE_PHRASE, 'utf8'),
      cipher.final(),
    ]).toString('base64');
    expect(await encryptCryptoJsFixture(FIXTURE_PIN, FIXTURE_PHRASE, salt)).toBe(ciphertext);
    const pinSalt = '01020304';
    const record: LegacyCryptoJsRecord = {
      kind: 'cryptojs',
      activeAddress: null,
      wallet: JSON.stringify({
        encryptedMnemonic: ciphertext,
        accounts: [],
        nextAccountIndex: 0,
      }),
      pin: JSON.stringify({
        salt: pinSalt,
        hash: pbkdf2Sync(FIXTURE_PIN, pinSalt, 10000, 64, 'sha256').toString('hex'),
      }),
    };
    await withLegacyWallet(record, FIXTURE_PIN, expectPhrase);
    derived.fill(0);
    password.fill(0);
    for (const bytes of blocks) bytes.fill(0);
  });

  test('returns a typed refusal for the wrong PIN before decrypting secrets', async () => {
    const decrypt = vi.spyOn(globalThis.crypto.subtle, 'decrypt');
    await expect(openLegacyWallet(cryptoJs, '111111')).rejects.toMatchObject({
      code: 'WRONG_PIN',
    });
    expect(decrypt).not.toHaveBeenCalled();
  });

  test.each([
    ['missing PIN record', { pin: null }],
    ['malformed JSON', { wallet: '{' }],
    ['malformed PIN hash', { pin: '{"hash":"bad","salt":"salt"}' }],
    ['missing wallet', { wallet: null }],
  ])('reports %s as corruption', async (_name, override) => {
    await expect(openLegacyWallet({ ...cryptoJs, ...override }, FIXTURE_PIN)).rejects.toMatchObject(
      { code: 'CORRUPT_RECORD' }
    );
  });

  test('refuses an invalid salted envelope and invalid decrypted mnemonic', async () => {
    const wallet = JSON.parse(cryptoJs.wallet!);
    wallet.encryptedMnemonic = Buffer.alloc(32).toString('base64');
    await expect(
      openLegacyWallet({ ...cryptoJs, wallet: JSON.stringify(wallet) }, FIXTURE_PIN)
    ).rejects.toMatchObject({ code: 'CORRUPT_RECORD' });
    wallet.encryptedMnemonic = await encryptCryptoJsFixture(FIXTURE_PIN, 'not a recovery phrase');
    await expect(
      openLegacyWallet({ ...cryptoJs, wallet: JSON.stringify(wallet) }, FIXTURE_PIN)
    ).rejects.toMatchObject({ code: 'CORRUPT_RECORD' });
  });

  test('checks the private key against its recorded address', async () => {
    const wallet = JSON.parse(cryptoJs.wallet!);
    wallet.accounts[0].privateKey = await encryptCryptoJsFixture(FIXTURE_PIN, FIXTURE_KEY);
    await expect(
      openLegacyWallet({ ...cryptoJs, wallet: JSON.stringify(wallet) }, FIXTURE_PIN)
    ).rejects.toMatchObject({ code: 'CORRUPT_RECORD' });
  });
});

describe('read-only discovery', () => {
  test('finds both formats and session namespaces without writes, including after wrong PINs', async () => {
    const session = {
      namespace: 'paxport-wallet-v2-session',
      kind: 'session',
      revision: 1,
      vaultKey: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]),
    };
    const rows = [
      mixedVault.value,
      session,
      { namespace: 'paxport-wallet-v2-auth', kind: 'auth-throttle' },
    ];
    const indexedDB = new IndexedDbDouble(rows);
    const localStorage = localRecords(mixedCryptoJs);
    const before = structuredClone([...localStorage.values]);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory, localStorage });
    expect(found.records.map((record) => record.kind)).toEqual(['vault', 'cryptojs']);
    expect(found.namespaces).toEqual(rows.map((row) => row.namespace));
    expect(found.database).toEqual({ exists: true, version: 2 });
    expect(found.localStorageKeys).toEqual([...LEGACY_LOCAL_STORAGE_KEYS]);
    expect(found.issues).toEqual([]);
    expect(JSON.stringify(found)).not.toContain('vaultKey');
    for (const record of found.records) {
      await withLegacyWallet(record, FIXTURE_PIN, expectMixedWallet);
      await expect(openLegacyWallet(record, '111111')).rejects.toMatchObject({
        code: 'WRONG_PIN',
      });
    }
    expect(indexedDB.opens).toEqual([{ name: LEGACY_DATABASE, version: undefined }]);
    expect(indexedDB.modes).toEqual(['readonly']);
    expect(indexedDB.close).toHaveBeenCalledOnce();
    expect(indexedDB.write).not.toHaveBeenCalled();
    expect(indexedDB.rows).toEqual(rows);
    expect([...localStorage.values]).toEqual(before);
    expect(localStorage.getItem.mock.calls.map(([key]) => key)).toEqual([
      ...LEGACY_LOCAL_STORAGE_KEYS,
    ]);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(localStorage.removeItem).not.toHaveBeenCalled();
    expect(localStorage.clear).not.toHaveBeenCalled();
  });

  test('reads a v1 database without upgrading or adding kind and namespace fields', async () => {
    const { vaultId, revision, manifest } = phraseVault.value;
    const row = { vaultId, revision, manifest };
    const indexedDB = new IndexedDbDouble([row], 1);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.database.version).toBe(1);
    expect(found.records).toHaveLength(1);
    await withLegacyWallet(found.records[0]!, FIXTURE_PIN, expectPhrase);
    expect(indexedDB.rows).toEqual([row]);
    expect(indexedDB.opens[0]!.version).toBeUndefined();
    expect(indexedDB.write).not.toHaveBeenCalled();
  });

  test('reports staged vaults independently of the committed vault', async () => {
    const rows = [phraseVault.value, { ...keyVault.value, namespace: 'paxport-wallet-v2-staged' }];
    const indexedDB = new IndexedDbDouble(rows);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.records).toHaveLength(2);
    await withLegacyWallet(found.records[1]!, FIXTURE_PIN, expectKey);
    expect(indexedDB.write).not.toHaveBeenCalled();
  });

  test('does not open an absent database when enumeration is supported', async () => {
    const indexedDB = new IndexedDbDouble([], null);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.database.exists).toBe(false);
    expect(found.records).toEqual([]);
    expect(found.issues).toEqual([]);
    expect(indexedDB.opens).toEqual([]);
    expect(indexedDB.created).toBe(0);
  });

  test('aborts creation on browsers without database enumeration', async () => {
    const indexedDB = new IndexedDbDouble([], null, false);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.database.exists).toBe(false);
    expect(found.issues).toEqual([]);
    expect(indexedDB.created).toBe(0);
    expect(indexedDB.abortUpgrade).toHaveBeenCalledOnce();
    expect(indexedDB.write).not.toHaveBeenCalled();
  });

  test('aborts creation if the database disappears after enumeration', async () => {
    const indexedDB = new IndexedDbDouble([], null);
    indexedDB.factory.databases = async () => [{ name: LEGACY_DATABASE, version: 2 }];
    expect((await findLegacyWallet({ indexedDB: indexedDB.factory })).database.exists).toBe(false);
    expect(indexedDB.abortUpgrade).toHaveBeenCalledOnce();
    expect(indexedDB.created).toBe(0);
  });

  test('reports a blocked database, still finds local records and closes a late connection', async () => {
    const indexedDB = new IndexedDbDouble([]);
    indexedDB.blocked = true;
    const found = await findLegacyWallet({
      indexedDB: indexedDB.factory,
      localStorage: localRecords(cryptoJs),
    });
    expect(found.records).toHaveLength(1);
    expect(found.issues).toEqual([{ source: 'indexedDB', code: 'STORAGE_UNAVAILABLE' }]);
    indexedDB.lateSuccess!();
    expect(indexedDB.close).toHaveBeenCalledOnce();
  });

  test('does not use a read result from an aborted transaction', async () => {
    const indexedDB = new IndexedDbDouble([phraseVault.value]);
    indexedDB.readAbort = true;
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory });
    expect(found.records).toEqual([]);
    expect(found.issues).toEqual([{ source: 'indexedDB', code: 'STORAGE_UNAVAILABLE' }]);
    expect(indexedDB.close).toHaveBeenCalledOnce();
  });

  test('reports inaccessible local storage without hiding a readable vault', async () => {
    const indexedDB = new IndexedDbDouble([phraseVault.value]);
    const found = await findLegacyWallet({
      indexedDB: indexedDB.factory,
      localStorage: {
        getItem: () => {
          throw new DOMException('Denied', 'SecurityError');
        },
      },
    });
    expect(found.records).toHaveLength(1);
    expect(found.issues).toEqual([{ source: 'localStorage', code: 'STORAGE_UNAVAILABLE' }]);
  });

  test('reports damaged and incomplete records without deleting them', async () => {
    const localStorage = new LocalStorageDouble(new Map([['paxeer_pin_hash', cryptoJs.pin!]]));
    const indexedDB = new IndexedDbDouble([
      { namespace: LEGACY_DATABASE, kind: 'vault', manifest: null },
    ]);
    const found = await findLegacyWallet({ indexedDB: indexedDB.factory, localStorage });
    expect(found.records).toHaveLength(2);
    for (const record of found.records) {
      await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
        code: 'CORRUPT_RECORD',
      });
    }
    expect(indexedDB.write).not.toHaveBeenCalled();
    expect(localStorage.removeItem).not.toHaveBeenCalled();
  });
});

describe('secret lifetime', () => {
  test('clears PIN bytes and decrypted plaintext buffers before returning', async () => {
    const imports: Uint8Array[] = [];
    const plaintexts: ArrayBuffer[] = [];
    const subtle = globalThis.crypto.subtle;
    const originalImport = subtle.importKey.bind(subtle);
    const originalDecrypt = subtle.decrypt.bind(subtle);
    vi.spyOn(subtle, 'importKey').mockImplementation(async (...args: any[]) => {
      if (args[0] === 'raw' && args[2] === 'PBKDF2') imports.push(args[1]);
      return (originalImport as any)(...args);
    });
    vi.spyOn(subtle, 'decrypt').mockImplementation(async (...args) => {
      const plaintext = await originalDecrypt(...args);
      plaintexts.push(plaintext);
      return plaintext;
    });
    await withLegacyWallet(keyVault, FIXTURE_PIN, expectKey);
    await withLegacyWallet(cryptoJsKey, FIXTURE_PIN, expectKey);
    expect(imports.length).toBeGreaterThanOrEqual(3);
    expect(plaintexts.length).toBeGreaterThanOrEqual(4);
    for (const bytes of imports) expect(bytes.every((byte) => byte === 0)).toBe(true);
    for (const buffer of plaintexts)
      expect(new Uint8Array(buffer).every((byte) => byte === 0)).toBe(true);
  });

  test.each([
    { kind: 'vault', throws: false },
    { kind: 'vault', throws: true },
    { kind: 'cryptojs', throws: false },
    { kind: 'cryptojs', throws: true },
  ])(
    'clears entropy and every imported key after the $kind consumer finishes (throws=$throws)',
    async ({ kind, throws }) => {
      const held: Uint8Array[] = [];
      const record = kind === 'vault' ? mixedVault : mixedCryptoJs;
      const operation = withLegacyWallet(record, FIXTURE_PIN, async (wallet) => {
        expectMixedWallet(wallet);
        held.push(wallet.entropy!);
        for (const account of wallet.accounts) {
          if (account.kind === 'imported') held.push(account.bytes);
        }
        await Promise.resolve();
        expectMixedWallet(wallet);
        if (throws) throw new Error('Migration failed');
        return 'migrated';
      });
      if (throws) await expect(operation).rejects.toThrow('Migration failed');
      else await expect(operation).resolves.toBe('migrated');
      expect(held).toHaveLength(3);
      for (const bytes of held) expect(bytes).toEqual(new Uint8Array(bytes.length));
    }
  );

  test.each(['vault', 'cryptojs'] as const)(
    'disposes the whole %s wallet without clearing a later independent result',
    async (kind) => {
      const record = kind === 'vault' ? mixedVault : mixedCryptoJs;
      const first = await openLegacyWallet(record, FIXTURE_PIN);
      const second = await openLegacyWallet(record, FIXTURE_PIN);
      try {
        expectMixedWallet(first);
        disposeLegacySecret(first);
        disposeLegacySecret(first);
        expect(first.entropy).toEqual(new Uint8Array(16));
        expect(first.accounts.filter((account) => account.kind === 'imported')).toEqual([
          { kind: 'imported', bytes: new Uint8Array(32), name: 'Savings' },
          { kind: 'imported', bytes: new Uint8Array(32), name: 'Spare' },
        ]);
        expectMixedWallet(second);
      } finally {
        disposeLegacySecret(first);
        disposeLegacySecret(second);
      }
    }
  );

  test.each(['vault', 'cryptojs'] as const)(
    'clears recovered imported keys if a later %s validation fails',
    async (kind) => {
      const record: LegacyWalletRecord =
        kind === 'vault'
          ? await buildLegacyVaultFixture({
              payload: { ...fixturePayload('mixed'), activeAccountId: 'missing' },
            })
          : { ...mixedCryptoJs, activeAddress: '0x0000000000000000000000000000000000000001' };
      const held: Uint8Array[] = [];
      const original = Uint8Array.from.bind(Uint8Array);
      vi.spyOn(Uint8Array, 'from').mockImplementation((...args: any[]) => {
        const bytes: Uint8Array<ArrayBuffer> = (original as any)(...args);
        if (
          [FIXTURE_KEY.slice(2), FIXTURE_SECOND_KEY.slice(2)].includes(
            Buffer.from(bytes).toString('hex')
          )
        ) {
          held.push(bytes);
        }
        return bytes;
      });
      await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
        code: 'CORRUPT_RECORD',
      });
      expect(held.length).toBeGreaterThanOrEqual(2);
      for (const bytes of held) expect(bytes).toEqual(new Uint8Array(32));
    }
  );

  test('clears authenticated plaintext even when validation refuses the payload', async () => {
    const record = await buildLegacyVaultFixture({
      payload: { ...fixturePayload(), mnemonic: 'bad' } as WalletPayloadV2,
    });
    const plaintexts: ArrayBuffer[] = [];
    const subtle = globalThis.crypto.subtle;
    const original = subtle.decrypt.bind(subtle);
    vi.spyOn(subtle, 'decrypt').mockImplementation(async (...args) => {
      const result = await original(...args);
      plaintexts.push(result);
      return result;
    });
    await expect(openLegacyWallet(record, FIXTURE_PIN)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });
    expect(plaintexts).toHaveLength(2);
    for (const bytes of plaintexts)
      expect(new Uint8Array(bytes).every((byte) => byte === 0)).toBe(true);
  });
});
