import {
  LEGACY_DATABASE,
  LEGACY_STORE,
  LEGACY_LOCAL_STORAGE_KEYS,
  LegacyWalletError,
  type LegacyWalletDiscovery,
  type LegacyWalletEnvironment,
  type LegacyWalletRecord,
} from './format.js';

async function openExisting(
  factory: NonNullable<LegacyWalletEnvironment['indexedDB']>
): Promise<IDBDatabase | null> {
  if (factory.databases) {
    const databases = await factory.databases();
    if (!databases.some((db) => db.name === LEGACY_DATABASE)) return null;
  }
  return new Promise((resolve, reject) => {
    // Omitting the version preserves v1 stores without invoking the old migration.
    const request = factory.open(LEGACY_DATABASE);
    let absent = false;
    let settled = false;
    request.onupgradeneeded = () => {
      absent = true;
      // Also covers the race where the database disappears after enumeration.
      request.transaction?.abort();
      request.result.close();
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      if (absent) resolve(null);
      else reject(new LegacyWalletError('STORAGE_UNAVAILABLE'));
    };
    request.onblocked = () => {
      settled = true;
      reject(new LegacyWalletError('STORAGE_UNAVAILABLE'));
    };
    request.onsuccess = () => {
      if (settled || absent) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
  });
}

function readRows(db: IDBDatabase): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(LEGACY_STORE, 'readonly');
    const request = transaction.objectStore(LEGACY_STORE).getAll();
    let rows: unknown[] = [];
    request.onsuccess = () => {
      rows = request.result as unknown[];
    };
    request.onerror = () => reject(new LegacyWalletError('STORAGE_UNAVAILABLE'));
    transaction.onabort = () => reject(new LegacyWalletError('STORAGE_UNAVAILABLE'));
    transaction.onerror = () => reject(new LegacyWalletError('STORAGE_UNAVAILABLE'));
    transaction.oncomplete = () => resolve(rows);
  });
}

export async function findLegacyWallet(
  environment: LegacyWalletEnvironment
): Promise<LegacyWalletDiscovery> {
  const records: LegacyWalletRecord[] = [];
  const namespaces: string[] = [];
  const localStorageKeys: string[] = [];
  const issues: Array<LegacyWalletDiscovery['issues'][number]> = [];
  let database: LegacyWalletDiscovery['database'] = { exists: false, version: null };
  if (environment.indexedDB) {
    let db: IDBDatabase | null = null;
    try {
      db = await openExisting(environment.indexedDB);
      if (db) {
        database = { exists: true, version: db.version };
        db.onversionchange = () => db?.close();
        if (!db.objectStoreNames.contains(LEGACY_STORE)) {
          issues.push({ source: 'indexedDB', code: 'CORRUPT_RECORD' });
        } else {
          for (const value of await readRows(db)) {
            if (!value || typeof value !== 'object') {
              issues.push({ source: 'indexedDB', code: 'CORRUPT_RECORD' });
              continue;
            }
            const row = value as Record<string, unknown>;
            const namespace = typeof row.namespace === 'string' ? row.namespace : LEGACY_DATABASE;
            namespaces.push(namespace);
            if (row.kind === 'vault' || (row.kind === undefined && 'manifest' in row)) {
              records.push({ kind: 'vault', namespace, value });
            }
          }
        }
      }
    } catch {
      issues.push({ source: 'indexedDB', code: 'STORAGE_UNAVAILABLE' });
    } finally {
      db?.close();
    }
  }
  if (environment.localStorage) {
    const values = new Map<string, string>();
    for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
      try {
        const value = environment.localStorage.getItem(key);
        if (value !== null) {
          localStorageKeys.push(key);
          values.set(key, value);
        }
      } catch {
        if (!issues.some((issue) => issue.source === 'localStorage')) {
          issues.push({ source: 'localStorage', code: 'STORAGE_UNAVAILABLE' });
        }
      }
    }
    if (values.has('paxeer_wallet_state') || values.has('paxeer_pin_hash')) {
      records.push({
        kind: 'cryptojs',
        wallet: values.get('paxeer_wallet_state') ?? null,
        pin: values.get('paxeer_pin_hash') ?? null,
        activeAddress: values.get('paxeer_active_account') ?? null,
      });
    }
  }
  return { records, database, namespaces, localStorageKeys, issues };
}
