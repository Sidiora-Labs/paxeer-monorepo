interface StoreConfig {
  name: string;
  keyPath?: string;
  autoIncrement?: boolean;
}

interface DatabaseConfig {
  name: string;
  version: number;
  stores: StoreConfig[];
}

export const PAXEER_NETWORK_SYMBOLS = {
  name: "PAXEER_NETWORK_SYMBOLS",
  keyPath: "symbol",
  autoIncrement: false,
};

export const PAXEER_NETWORK_MAIN_CHAIN_INFO = {
  name: "PAXEER_NETWORK_MAIN_CHAIN_INFO",
  keyPath: "chain_id",
  autoIncrement: false,
};

export const PAXEER_NETWORK_TEST_CHAIN_INFO = {
  name: "PAXEER_NETWORK_TEST_CHAIN_INFO",
  keyPath: "chain_id",
  autoIncrement: false,
};

export const PAXEER_NETWORK_MAIN_TOKEN = {
  name: "PAXEER_NETWORK_MAIN_TOKEN",
  keyPath: "token",
  autoIncrement: false,
};

export const PAXEER_NETWORK_TEST_TOKEN = {
  name: "PAXEER_NETWORK_TEST_TOKEN",
  keyPath: "token",
  autoIncrement: false,
};

export const DEFAULT_DATABASE_CONFIG: DatabaseConfig = {
  name: "PAXEER_NETWORK_STORE",
  version: 5,
  stores: [
    PAXEER_NETWORK_MAIN_CHAIN_INFO,
    PAXEER_NETWORK_TEST_CHAIN_INFO,
    PAXEER_NETWORK_MAIN_TOKEN,
    PAXEER_NETWORK_SYMBOLS,
    PAXEER_NETWORK_TEST_TOKEN,
  ],
};

class IndexedDBManager {
  private pending?: Promise<IDBDatabase>;
  private config = DEFAULT_DATABASE_CONFIG;

  private open(version?: number): Promise<IDBDatabase> {
    const { name, stores } = this.config;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      let blocked = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const { name, keyPath, autoIncrement } of stores) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, {
              keyPath,
              autoIncrement: autoIncrement ?? true,
            });
          }
        }
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Cache upgrade blocked"));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) db.close();
        else resolve(db);
      };
    });
  }

  private async connect() {
    // Inspect the actual schema, including profiles written by a newer build.
    let db = await this.open();
    const missing = () =>
      this.config.stores.some(
        ({ name }) => !db.objectStoreNames.contains(name),
      );
    if (db.version < this.config.version || missing()) {
      const target = Math.max(this.config.version, db.version + 1);
      db.close();
      db = await this.open(target);
    }
    if (missing()) {
      db.close();
      throw new Error("Cache schema unavailable");
    }
    const release = () => {
      db.close();
      this.pending = undefined;
    };
    db.onversionchange = release;
    db.onclose = release;
    return db;
  }

  public async initializeDatabase(config: DatabaseConfig): Promise<void> {
    if (!this.pending) this.config = config;
    await (this.pending ??= this.connect());
  }

  public async getConnection(
    dbName: string,
    storeName: string,
  ): Promise<IDBDatabase> {
    const db = await (this.pending ??= this.connect());
    if (db.name !== dbName || !db.objectStoreNames.contains(storeName)) {
      throw new Error("Cache store unavailable");
    }
    return db;
  }
}

export const indexedDBManager = new IndexedDBManager();

export const initializeAppDatabase = (config: DatabaseConfig) =>
  indexedDBManager.initializeDatabase(config);

export type { IndexedDBManager, DatabaseConfig, StoreConfig };
