import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import {
  DEFAULT_DATABASE_CONFIG as config,
  indexedDBManager,
} from "./indexedDBManager";
import { createIndexedDBStorage } from "./persistIndexedDB";

for (const version of [1, 5, 16]) {
  test(`repair version ${version} in place`, async () => {
    globalThis.indexedDB = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open(config.name, version);
      r.onupgradeneeded = () =>
        r.result.createObjectStore("other").put("saved", 1);
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        r.result.close();
        resolve();
      };
    });
    const stores = config.stores.map(({ name }) =>
      createIndexedDBStorage({ dbName: config.name, storeName: name }),
    );
    await Promise.all(
      stores.map(async (store, index) => {
        const row = { [config.stores[index].keyPath!]: "one" };
        await store.setItem([row]);
        assert.deepEqual(await store.getItem(), [row]);
      }),
    );
    const db = await indexedDBManager.getConnection(config.name, "other");
    assert.ok(db.version > version);
    const req = db.transaction("other").objectStore("other").get(1);
    await new Promise<void>((resolve) => {
      req.onsuccess = () => resolve();
    });
    assert.equal(req.result, "saved");
    db.onversionchange?.call(db, {} as IDBVersionChangeEvent);
  });
}

test("an unavailable cache falls back once", async () => {
  let attempts = 0;
  globalThis.indexedDB = new IDBFactory();
  indexedDB.open = () => {
    attempts++;
    throw new Error("Unavailable");
  };
  const store = createIndexedDBStorage({
    dbName: config.name,
    storeName: config.stores[0].name,
  });
  assert.equal(await store.getItem(), null);
  assert.equal(await store.getItem(), null);
  assert.equal(attempts, 1);
});
