import { getSwapPort, type SwapStorage } from './ports.js';

export type { SwapStorage } from './ports.js';

export function swapStorage(): SwapStorage {
  const storage = getSwapPort('storage')();
  if (!storage) throw new Error('Durable swap storage is unavailable');
  return storage;
}

export function writeSwapRecord(storage: SwapStorage, key: string, value: unknown): void {
  const encoded = JSON.stringify(value);
  storage.setItem(key, encoded);
  if (storage.getItem(key) !== encoded) throw new Error('Swap record could not be persisted');
}
