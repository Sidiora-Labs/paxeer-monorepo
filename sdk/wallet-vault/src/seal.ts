import { browserCrypto } from './ports.js';
import { isValidPin } from './pin.js';

export const PIN_ITERATIONS = 600_000;
const VERSION = 1;
const CIPHER = 'AES-256-GCM';
const DERIVATION = 'PBKDF2-SHA256';

interface SlotEnvelope {
  readonly nonce: Uint8Array;
  readonly deviceNonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}

export interface PinSlot extends SlotEnvelope {
  readonly id: 'pin';
  readonly kind: 'pin';
  readonly derivation: typeof DERIVATION;
  readonly iterations: number;
  readonly salt: Uint8Array;
}

export interface KeySlot extends SlotEnvelope {
  readonly id: string;
  readonly kind: 'key';
}

export interface LockRecord {
  readonly version: typeof VERSION;
  readonly cipher: typeof CIPHER;
  readonly slots: readonly (PinSlot | KeySlot)[];
}

export interface ItemRecord {
  readonly version: typeof VERSION;
  readonly cipher: typeof CIPHER;
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}

const openedKeys = new WeakMap<OpenedLock, CryptoKey>();

export function keptLockKey(opened: OpenedLock): CryptoKey {
  const key = openedKeys.get(opened);
  if (!key) throw new Error('LOCK_REFUSED');
  return key;
}

export interface OpenedLock {
  seal(bytes: Uint8Array, kind: string, context: string): Promise<ItemRecord>;
  withItem<T>(
    item: ItemRecord,
    kind: string,
    context: string,
    use: (bytes: Uint8Array) => T | Promise<T>
  ): Promise<T>;
}

export function createSeal(crypto: Crypto) {
  function randomBytes(length: number): Uint8Array<ArrayBuffer> {
    return crypto.getRandomValues(new Uint8Array(length));
  }

  function aad(...values: unknown[]): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(JSON.stringify(values));
  }

  function requirePin(pin: string): void {
    if (!isValidPin(pin)) throw new Error('PIN_INVALID');
  }

  function validateLock(record: LockRecord): PinSlot {
    if (
      record.version !== VERSION ||
      record.cipher !== CIPHER ||
      !Array.isArray(record.slots) ||
      record.slots.length === 0
    )
      throw new Error('LOCK_INVALID');
    const ids = new Set<string>();
    let pin: PinSlot | undefined;
    for (const slot of record.slots) {
      if (
        !slot ||
        typeof slot.id !== 'string' ||
        !slot.id ||
        ids.has(slot.id) ||
        !(slot.nonce instanceof Uint8Array) ||
        slot.nonce.length !== 12 ||
        !(slot.deviceNonce instanceof Uint8Array) ||
        slot.deviceNonce.length !== 12 ||
        !(slot.ciphertext instanceof Uint8Array) ||
        slot.ciphertext.length !== 64
      )
        throw new Error('LOCK_INVALID');
      ids.add(slot.id);
      if (slot.kind === 'pin') {
        if (
          slot.id !== 'pin' ||
          slot.derivation !== DERIVATION ||
          !Number.isSafeInteger(slot.iterations) ||
          slot.iterations < PIN_ITERATIONS ||
          !(slot.salt instanceof Uint8Array) ||
          slot.salt.length !== 32
        )
          throw new Error('LOCK_INVALID');
        pin = slot;
      } else if (slot.kind !== 'key' || slot.id === 'pin') throw new Error('LOCK_INVALID');
    }
    if (!pin) throw new Error('LOCK_INVALID');
    return pin;
  }

  async function aesKey(bytes: Uint8Array): Promise<CryptoKey> {
    if (bytes.length !== 32) throw new Error('KEY_INVALID');
    const copy = new Uint8Array(bytes);
    try {
      return await crypto.subtle.importKey('raw', copy, 'AES-GCM', false, [
        'encrypt',
        'decrypt',
      ]);
    } finally {
      copy.fill(0);
    }
  }

  async function pinKey(pin: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    requirePin(pin);
    const bytes = new TextEncoder().encode(pin);
    try {
      const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, [
        'deriveKey',
      ]);
      return await crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: new Uint8Array(salt),
          iterations,
        },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    } finally {
      bytes.fill(0);
    }
  }

  function slotContext(slot: Pick<PinSlot | KeySlot, 'id' | 'kind'>): Uint8Array<ArrayBuffer> {
    return aad('slot', VERSION, CIPHER, slot.id, slot.kind);
  }

  async function wrap(
    bytes: Uint8Array,
    key: CryptoKey,
    deviceKey: CryptoKey,
    slot: Pick<PinSlot | KeySlot, 'id' | 'kind'>
  ): Promise<SlotEnvelope> {
    const nonce = randomBytes(12);
    const deviceNonce = randomBytes(12);
    const additionalData = slotContext(slot);
    const copy = new Uint8Array(bytes);
    let inner: Uint8Array<ArrayBuffer> | undefined;
    try {
      inner = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData }, key, copy)
      );
      const ciphertext = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: deviceNonce, additionalData },
          deviceKey,
          inner
        )
      );
      return { nonce, deviceNonce, ciphertext };
    } finally {
      copy.fill(0);
      inner?.fill(0);
    }
  }

  async function unwrap(
    slot: PinSlot | KeySlot,
    key: CryptoKey,
    deviceKey: CryptoKey
  ): Promise<Uint8Array<ArrayBuffer>> {
    const additionalData = slotContext(slot);
    const inner = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(slot.deviceNonce),
          additionalData,
        },
        deviceKey,
        new Uint8Array(slot.ciphertext)
      )
    );
    try {
      const bytes = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(slot.nonce), additionalData },
          key,
          inner
        )
      );
      if (bytes.length !== 32) {
        bytes.fill(0);
        throw new Error('LOCK_INVALID');
      }
      return bytes;
    } finally {
      inner.fill(0);
    }
  }

  async function makePinSlot(
    bytes: Uint8Array,
    pin: string,
    deviceKey: CryptoKey
  ): Promise<PinSlot> {
    const salt = randomBytes(32);
    const descriptor = { id: 'pin', kind: 'pin' } as const;
    const key = await pinKey(pin, salt, PIN_ITERATIONS);
    return {
      ...descriptor,
      derivation: DERIVATION,
      iterations: PIN_ITERATIONS,
      salt,
      ...(await wrap(bytes, key, deviceKey, descriptor)),
    };
  }

  async function withPinBytes<T>(
    record: LockRecord,
    pin: string,
    deviceKey: CryptoKey,
    use: (bytes: Uint8Array) => Promise<T>
  ): Promise<T> {
    let bytes: Uint8Array | undefined;
    try {
      const slot = validateLock(record);
      const key = await pinKey(pin, slot.salt, slot.iterations);
      bytes = await unwrap(slot, key, deviceKey);
      return await use(bytes);
    } catch {
      throw new Error('LOCK_REFUSED');
    } finally {
      bytes?.fill(0);
    }
  }

  function handle(key: CryptoKey): OpenedLock {
    const opened: OpenedLock = {
      async seal(bytes, kind, context) {
        const copy = new Uint8Array(bytes);
        try {
          const nonce = randomBytes(12);
          const ciphertext = new Uint8Array(
            await crypto.subtle.encrypt(
              {
                name: 'AES-GCM',
                iv: nonce,
                additionalData: aad('item', VERSION, kind, context),
              },
              key,
              copy
            )
          );
          return { version: VERSION, cipher: CIPHER, nonce, ciphertext };
        } catch {
          throw new Error('ITEM_REFUSED');
        } finally {
          copy.fill(0);
        }
      },
      async withItem(item, kind, context, use) {
        let bytes: Uint8Array;
        try {
          if (
            item.version !== VERSION ||
            item.cipher !== CIPHER ||
            !(item.nonce instanceof Uint8Array) ||
            item.nonce.length !== 12 ||
            !(item.ciphertext instanceof Uint8Array) ||
            item.ciphertext.length < 16
          )
            throw new Error('ITEM_INVALID');
          bytes = new Uint8Array(
            await crypto.subtle.decrypt(
              {
                name: 'AES-GCM',
                iv: new Uint8Array(item.nonce),
                additionalData: aad('item', item.version, kind, context),
              },
              key,
              new Uint8Array(item.ciphertext)
            )
          );
        } catch {
          throw new Error('ITEM_REFUSED');
        }
        try {
          return await use(bytes);
        } catch {
          throw new Error('ITEM_USE_FAILED');
        } finally {
          bytes.fill(0);
        }
      },
    };
    openedKeys.set(opened, key);
    return opened;
  }

  async function createLock(pin: string, deviceKey: CryptoKey): Promise<LockRecord> {
    requirePin(pin);
    const bytes = randomBytes(32);
    try {
      return {
        version: VERSION,
        cipher: CIPHER,
        slots: [await makePinSlot(bytes, pin, deviceKey)],
      };
    } catch {
      throw new Error('LOCK_REFUSED');
    } finally {
      bytes.fill(0);
    }
  }

  async function openLock(
    record: LockRecord,
    pin: string,
    deviceKey: CryptoKey
  ): Promise<OpenedLock> {
    return withPinBytes(record, pin, deviceKey, async (bytes) => handle(await aesKey(bytes)));
  }

  async function withKeyBytes<T>(
    record: LockRecord,
    id: string,
    keyBytes: Uint8Array,
    deviceKey: CryptoKey,
    use: (bytes: Uint8Array) => Promise<T>
  ): Promise<T> {
    let bytes: Uint8Array | undefined;
    try {
      validateLock(record);
      const slot = record.slots.find((entry) => entry.id === id && entry.kind === 'key');
      if (!slot) throw new Error('SLOT_INVALID');
      bytes = await unwrap(slot, await aesKey(keyBytes), deviceKey);
      return await use(bytes);
    } catch {
      throw new Error('LOCK_REFUSED');
    } finally {
      bytes?.fill(0);
    }
  }

  async function openLockWithKey(
    record: LockRecord,
    id: string,
    keyBytes: Uint8Array,
    deviceKey: CryptoKey
  ): Promise<OpenedLock> {
    return withKeyBytes(record, id, keyBytes, deviceKey, async (bytes) =>
      handle(await aesKey(bytes))
    );
  }

  async function changePinWithKey(
    record: LockRecord,
    id: string,
    keyBytes: Uint8Array,
    deviceKey: CryptoKey,
    nextPin: string
  ): Promise<LockRecord> {
    requirePin(nextPin);
    return withKeyBytes(record, id, keyBytes, deviceKey, async (bytes) => {
      const slot = await makePinSlot(bytes, nextPin, deviceKey);
      return {
        ...record,
        slots: record.slots.map((entry) => (entry.kind === 'pin' ? slot : entry)),
      };
    });
  }

  async function addKeySlotWithKey(
    record: LockRecord,
    proofId: string,
    proofKey: Uint8Array,
    deviceKey: CryptoKey,
    id: string,
    keyBytes: Uint8Array
  ): Promise<LockRecord> {
    return withKeyBytes(record, proofId, proofKey, deviceKey, async (bytes) => {
      if (!id || record.slots.some((slot) => slot.id === id)) throw new Error('SLOT_INVALID');
      const descriptor = { id, kind: 'key' } as const;
      const slot: KeySlot = {
        ...descriptor,
        ...(await wrap(bytes, await aesKey(keyBytes), deviceKey, descriptor)),
      };
      return { ...record, slots: [...record.slots, slot] };
    });
  }

  async function addKeySlot(
    record: LockRecord,
    pin: string,
    deviceKey: CryptoKey,
    id: string,
    keyBytes: Uint8Array
  ): Promise<LockRecord> {
    return withPinBytes(record, pin, deviceKey, async (bytes) => {
      if (!id || record.slots.some((slot) => slot.id === id)) throw new Error('SLOT_INVALID');
      const descriptor = { id, kind: 'key' } as const;
      const slot: KeySlot = {
        ...descriptor,
        ...(await wrap(bytes, await aesKey(keyBytes), deviceKey, descriptor)),
      };
      return { ...record, slots: [...record.slots, slot] };
    });
  }

  function removeKeySlot(record: LockRecord, id: string): LockRecord {
    validateLock(record);
    if (!record.slots.some((slot) => slot.id === id && slot.kind === 'key'))
      throw new Error('SLOT_INVALID');
    return { ...record, slots: record.slots.filter((slot) => slot.id !== id) };
  }

  async function changePin(
    record: LockRecord,
    pin: string,
    nextPin: string,
    deviceKey: CryptoKey
  ): Promise<LockRecord> {
    requirePin(nextPin);
    return withPinBytes(record, pin, deviceKey, async (bytes) => {
      const slot = await makePinSlot(bytes, nextPin, deviceKey);
      return {
        ...record,
        slots: record.slots.map((entry) => (entry.kind === 'pin' ? slot : entry)),
      };
    });
  }

  return {
    resume: handle,
    createLock,
    openLock,
    openLockWithKey,
    changePinWithKey,
    addKeySlotWithKey,
    addKeySlot,
    removeKeySlot,
    changePin,
  };
}
export const createLock = (...args: Parameters<ReturnType<typeof createSeal>['createLock']>) =>
  createSeal(browserCrypto()).createLock(...args);
export const openLock = (...args: Parameters<ReturnType<typeof createSeal>['openLock']>) =>
  createSeal(browserCrypto()).openLock(...args);
export const openLockWithKey = (
  ...args: Parameters<ReturnType<typeof createSeal>['openLockWithKey']>
) => createSeal(browserCrypto()).openLockWithKey(...args);
export const changePinWithKey = (
  ...args: Parameters<ReturnType<typeof createSeal>['changePinWithKey']>
) => createSeal(browserCrypto()).changePinWithKey(...args);
export const addKeySlotWithKey = (
  ...args: Parameters<ReturnType<typeof createSeal>['addKeySlotWithKey']>
) => createSeal(browserCrypto()).addKeySlotWithKey(...args);
export const addKeySlot = (...args: Parameters<ReturnType<typeof createSeal>['addKeySlot']>) =>
  createSeal(browserCrypto()).addKeySlot(...args);
export const removeKeySlot = (
  ...args: Parameters<ReturnType<typeof createSeal>['removeKeySlot']>
) => createSeal(browserCrypto()).removeKeySlot(...args);
export const changePin = (...args: Parameters<ReturnType<typeof createSeal>['changePin']>) =>
  createSeal(browserCrypto()).changePin(...args);
