import type { VaultClock } from './ports.js';
import { createSeal, keptLockKey, type ItemRecord } from './seal.js';
import {
  KeptWalletSession as WalletSession,
  type KeptIdleMinutes,
  type SessionChannel,
} from './session.js';
import type { WalletStore } from './store.js';
import { VaultHolding } from './vault.js';

export const KEPT_SESSION_KEY = 'vault-kept-session';
const GENERATION_KEY = 'vault-session-generation';
const MAX_AGE = 8 * 60 * 60_000;
interface Timing {
  id: string;
  token: string;
  generation?: string;
  unlockedAt: number;
  lastActivity: number;
  idleMinutes: KeptIdleMinutes;
}
interface KeptRecord {
  key: CryptoKey;
  time: ItemRecord;
}

export function createKeptSession(options: {
  store: WalletStore;
  crypto: Crypto;
  clock: VaultClock;
  idleMinutes?: KeptIdleMinutes | 1;
  channel?: SessionChannel;
  session?: WalletSession<VaultHolding, unknown>;
}) {
  const { store, crypto, clock } = options;
  let channel = options.channel;
  if (!store.compareAndWrite) throw new Error('SESSION_STORE_UNAVAILABLE');
  const compareAndWrite = store.compareAndWrite.bind(store);
  const seal = createSeal(crypto);
  let pending = Promise.resolve();
  let closed = false;
  let restoring = false;
  let token: string | undefined;
  let generation: string | undefined;
  let holding: VaultHolding | undefined;
  let persisted: string | undefined;
  let epoch = 0;
  let operationEpoch = 0;
  let replacement: { epoch: number; operation: number } | undefined;
  const randomId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0')
    ).join('');
  const stamp = (timing: Timing) =>
    JSON.stringify([
      timing.id,
      timing.token,
      timing.generation,
      timing.unlockedAt,
      timing.lastActivity,
      timing.idleMinutes,
    ]);

  function enqueue(operation: () => Promise<void>): Promise<void> {
    // A failed write must not prevent a later lock from erasing the kept key.
    pending = pending.then(operation, operation);
    return pending;
  }

  function notify(type: 'lock' | 'session'): void {
    channel?.postMessage({ type });
  }

  const session =
    options.session ??
    new WalletSession<VaultHolding, unknown, KeptIdleMinutes>({
      kept: true,
      now: () => clock.now(),
      setTimeout: (callback, delay) =>
        clock.setTimeout(() => {
          // A different tab may have extended the idle deadline since this timer was set.
          return restore()
            .then(() => {
              if (!token) callback();
            })
            .catch(() => session.lock());
        }, delay),
      clearTimeout: (timer) => clock.clearTimeout(timer),
      idleMinutes: options.idleMinutes === 1 ? 5 : (options.idleMinutes ?? 15),
    });

  function clearLocal(): void {
    restoring = true;
    try {
      session.lock('another-page');
    } finally {
      restoring = false;
    }
    holding = undefined;
    token = undefined;
    persisted = undefined;
  }

  function erase(): Promise<void> {
    epoch++;
    token = undefined;
    holding = undefined;
    const next = randomId();
    return enqueue(async () => {
      await store.write([[GENERATION_KEY, next], [KEPT_SESSION_KEY]]);
      generation = next;
      notify('lock');
    });
  }

  const detachLock = session.onLock(() => {
    if (restoring || closed) return;
    void erase().catch(() => {});
  });

  async function restore(): Promise<void> {
    const started = epoch;
    await pending;
    if (closed) throw new Error('SESSION_CLOSED');
    if (started !== epoch) return;
    const savedGeneration = await store.get<string>(GENERATION_KEY);
    const record = await store.get<KeptRecord>(KEPT_SESSION_KEY);
    if (started !== epoch || closed) return;
    generation = savedGeneration;
    if (!record) {
      if (token) clearLocal();
      return;
    }
    try {
      const key = record.key;
      if (
        key.type !== 'secret' ||
        key.extractable ||
        key.algorithm.name !== 'AES-GCM' ||
        (key.algorithm as AesKeyAlgorithm).length !== 256 ||
        !key.usages.includes('encrypt') ||
        !key.usages.includes('decrypt')
      )
        throw new Error('SESSION_INVALID');
      const opened = seal.resume(key);
      const timing = await opened.withItem(
        record.time,
        'kept-session',
        KEPT_SESSION_KEY,
        (bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Timing
      );
      const currentGeneration = await store.get<string>(GENERATION_KEY);
      // Lock, release or close can finish while the database read is pending.
      if (started !== epoch || closed) return;
      if (savedGeneration !== currentGeneration) {
        clearLocal();
        return;
      }
      const now = clock.now();
      if (
        typeof timing.id !== 'string' ||
        typeof timing.token !== 'string' ||
        timing.generation !== savedGeneration ||
        !Number.isFinite(timing.unlockedAt) ||
        !Number.isFinite(timing.lastActivity) ||
        ![5, 15, 30, 60].includes(timing.idleMinutes) ||
        timing.lastActivity < timing.unlockedAt ||
        now < timing.lastActivity ||
        now >= timing.unlockedAt + MAX_AGE ||
        now >= timing.lastActivity + timing.idleMinutes * 60_000
      ) {
        throw new Error('SESSION_INVALID');
      }
      restoring = true;
      try {
        if (token !== timing.token || !holding) holding = new VaultHolding(timing.id, opened);
        session.resume(holding, timing);
        token = timing.token;
        persisted = stamp(timing);
      } finally {
        restoring = false;
      }
    } catch {
      if (started !== epoch || closed) return;
      clearLocal();
      const next = randomId();
      if (
        await compareAndWrite(GENERATION_KEY, savedGeneration, [
          [GENERATION_KEY, next],
          [KEPT_SESSION_KEY],
        ])
      ) {
        generation = next;
        notify('lock');
      }
    }
  }

  async function persist(force = false): Promise<void> {
    await pending;
    const timing = session.snapshot();
    if (!timing || closed) return;
    const current = session.use((value) => value);
    const opened = current.use((value) => value);
    if (holding !== current) token = randomId();
    holding = current;
    const started = epoch;
    const expected = generation;
    const record = { ...timing, id: current.id, token: token!, generation };
    const nextStamp = stamp(record);
    if (!force && nextStamp === persisted) return;
    const bytes = new TextEncoder().encode(JSON.stringify(record));
    try {
      const time = await opened.seal(bytes, 'kept-session', KEPT_SESSION_KEY);
      await enqueue(async () => {
        if (started !== epoch || session.state === 'locked' || closed) return;
        const saved = await compareAndWrite(GENERATION_KEY, expected, [
          [KEPT_SESSION_KEY, { key: keptLockKey(opened), time } satisfies KeptRecord],
        ]);
        if (!saved) clearLocal();
        else {
          persisted = nextStamp;
          notify('session');
        }
      });
    } finally {
      bytes.fill(0);
    }
  }

  const receive = (event: Event) => {
    const data: unknown = (event as MessageEvent).data;
    if (!data || typeof data !== 'object' || !('type' in data)) return;
    if (data.type === 'lock') {
      epoch++;
      clearLocal();
    } else if (data.type === 'session') {
      void restore().catch(() => session.lock());
    }
  };
  channel?.addEventListener('message', receive);

  return {
    attachChannel(next: SessionChannel | undefined): void {
      channel?.removeEventListener('message', receive);
      channel = next;
      channel?.addEventListener('message', receive);
    },
    session: {
      get state() {
        return session.state;
      },
      use<T>(operation: (value: VaultHolding) => T): T {
        return session.use(operation);
      },
      unlock(value: VaultHolding): void {
        const replacing =
          replacement?.epoch === epoch && replacement.operation === operationEpoch;
        replacement = undefined;
        if ((operationEpoch !== epoch && !replacing) || closed) {
          value.clear();
          throw new Error('SESSION_LOCKED');
        }
        if (replacing) operationEpoch = epoch;
        restoring = true;
        try {
          session.unlock(value);
        } finally {
          restoring = false;
        }
      },
      lock(): void {
        const mayReplace = operationEpoch === epoch && !closed;
        session.lock();
        if (mayReplace) {
          // A vault reset replaces its holding synchronously after locking.
          const current = { epoch, operation: operationEpoch };
          replacement = current;
          void Promise.resolve().then(() => {
            if (replacement === current) replacement = undefined;
          });
        }
      },
    },
    view: session,
    restore,
    release(): void {
      epoch++;
      session.release();
      holding = undefined;
      token = undefined;
    },
    flush: () => pending,
    async beforeOperation(): Promise<void> {
      await restore();
      operationEpoch = epoch;
    },
    persist,
    async activity(): Promise<void> {
      await restore();
      session.activity();
      await persist();
    },
    async setIdleMinutes(minutes: KeptIdleMinutes | 1): Promise<void> {
      await restore();
      session.setIdleMinutes(minutes === 1 ? 5 : minutes);
      await persist();
    },
    async lock(): Promise<void> {
      clearLocal();
      await erase();
    },
    async close(): Promise<void> {
      closed = true;
      epoch++;
      detachLock();
      session.dispose();
      channel?.removeEventListener('message', receive);
      channel?.close();
      await pending;
    },
  };
}
