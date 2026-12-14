import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import {
  attemptState,
  EvidenceIntegrityError,
  restorePending,
  serializePending,
  type PendingAttemptRecord,
  type ReceiptEvidence,
} from './domain';

export type PendingStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;

// The hidden rail can start before the sheet mounts. Both must give the
// visible action and subsequent price refreshes priority over history.
class PruneGate {
  private timer?: ReturnType<typeof setTimeout>;
  private quotes = 0;
  private wake?: () => void;

  defer() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.offer(), 5000);
  }

  offer() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.wake?.();
  }

  startQuote() {
    this.quotes++;
    return () => {
      this.quotes--;
      this.wake?.();
    };
  }

  async wait() {
    while (this.timer !== undefined || this.quotes > 0)
      await new Promise<void>(resolve => { this.wake = resolve; });
    this.wake = undefined;
  }
}

const pruning = new WeakMap<PendingStorage, Map<string, PruneGate>>();

export class PendingAttemptStore {
  readonly key: string;

  constructor(
    private readonly storage: PendingStorage,
    readonly account: string,
  ) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(account))
      throw new Error('invalid_account');
    this.key = `sidiora:pending:1:125:${account.toLowerCase()}`;
  }

  load(now = Date.now()): {
    records: PendingAttemptRecord[];
    corrupt: boolean;
  } {
    let text: string | null;
    try {
      text = this.storage.getItem(this.key);
    } catch {
      return { records: [], corrupt: true };
    }
    if (text === null) return { records: [], corrupt: false };
    if (text.length > 300000) return { records: [], corrupt: true };
    let values: unknown;
    try {
      values = JSON.parse(text);
    } catch {
      return { records: [], corrupt: true };
    }
    if (!Array.isArray(values) || values.length > 200)
      return { records: [], corrupt: true };
    let corrupt = false;
    const records: PendingAttemptRecord[] = [];
    for (const value of values) {
      const restored = restorePending(
        JSON.stringify([value]),
        this.account,
        now,
      );
      if (
        restored.corrupt ||
        restored.records.some(
          (record) =>
            record.nonce !== undefined &&
            (!Number.isSafeInteger(record.nonce) || record.nonce < 0),
        )
      ) {
        corrupt = true;
        continue;
      }
      for (const record of restored.records) {
        if (
          records.some(
            (existing) =>
              existing.txHash.toLowerCase() === record.txHash.toLowerCase(),
          )
        ) {
          corrupt = true;
          continue;
        }
        records.push(record);
      }
    }
    return { records, corrupt };
  }

  save(record: PendingAttemptRecord, now = Date.now()): void {
    if (
      record.chainId !== 125 ||
      record.from.toLowerCase() !== this.account.toLowerCase()
    ) {
      throw new Error('pending_scope_mismatch');
    }
    if (
      record.version !== 1 ||
      (record.nonce !== undefined &&
        (!Number.isSafeInteger(record.nonce) || record.nonce < 0))
    )
      throw new Error('invalid_pending_record');
    const validated = restorePending(
      serializePending([record], this.account, now),
      this.account,
      now,
    );
    if (validated.corrupt || validated.records.length !== 1)
      throw new Error('invalid_pending_record');
    const loaded = this.load(now);
    if (loaded.corrupt) throw new Error('corrupt_pending_storage');
    const records = loaded.records.filter(
      (value) => value.txHash.toLowerCase() !== record.txHash.toLowerCase(),
    );
    this.storage.setItem(
      this.key,
      serializePending([...records, record], this.account, now),
    );
  }

  remove(txHash: string, now = Date.now()): void {
    this.removeMany([txHash], now);
  }

  private removeMany(hashes: string[], now = Date.now()): void {
    const settled = new Set(hashes.map(hash => hash.toLowerCase()));
    const loaded = this.load(now);
    if (loaded.corrupt) throw new Error('corrupt_pending_storage');
    this.storage.setItem(
      this.key,
      serializePending(
        loaded.records.filter(
          (record) => !settled.has(record.txHash.toLowerCase()),
        ),
        this.account,
        now,
      ),
    );
  }

  actionOffered() {
    pruning.get(this.storage)?.get(this.key)?.offer();
  }

  startQuote() {
    return pruning.get(this.storage)?.get(this.key)?.startQuote();
  }

  // The rail and sheet can mount and remount independently. A cleanup pass
  // belongs to their shared store and never publishes a fill or changes UI.
  async prune(
    history: PendingAttemptRecord[],
    read: (hash: string, signal: AbortSignal) => Promise<ReceiptEvidence>,
  ): Promise<void> {
    const keys = pruning.get(this.storage) ?? new Map<string, PruneGate>();
    const current = keys.get(this.key);
    const gate = current ?? new PruneGate();
    gate.defer();
    if (current) return;
    keys.set(this.key, gate);
    pruning.set(this.storage, keys);
    try {
      // Reserve a reader for foreground confirmation. Re-read storage on
      // each write so that an order submitted during cleanup survives.
      for (let i = 0; i < history.length; i += 2) {
        await gate.wait();
        const signal = AbortSignal.timeout(RECEIPT_LOOKUP_DEADLINE_MS);
        const settled: string[] = [];
        await Promise.all(history.slice(i, i + 2).map(async ({ txHash }) => {
          try {
            const receipt = await read(txHash, signal);
            if (receipt.transactionHash.toLowerCase() === txHash.toLowerCase() &&
                receipt.blockNumber != null && (receipt.status === 'success' || receipt.status === 'reverted'))
              settled.push(txHash);
          } catch {
            // Leave missing or unavailable receipts for history and manual lookup.
          }
        }));
        if (settled.length) this.removeMany(settled);
      }
    } catch {
      // A failed storage write can be retried on reload.
    } finally {
      keys.delete(this.key);
    }
  }

  page(offset = 0, now = Date.now()): ReturnType<PendingAttemptStore['load']> {
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new Error('invalid_page');
    const loaded = this.load(now);
    return { ...loaded, records: loaded.records.slice(offset, offset + 25) };
  }

  clear(): void {
    this.storage.removeItem(this.key);
  }
}

export type RecoveryUpdate = {
  attempt: Readonly<PendingAttemptRecord>;
  state:
    | ReturnType<typeof attemptState>
    | 'quarantined'
    | 'cancelled'
    | 'replaced'
    | 'changed_action';
  receipt?: ReceiptEvidence;
  error?: unknown;
};
export type RecoveryObservation = {
  kind: 'read_start' | 'read_end' | 'retry_scheduled' | 'wake';
  txHash: string;
  at: number;
  monotonicMs: number;
  activeReaders: number;
  retries: number;
  delayMs?: number;
  state?: RecoveryUpdate['state'];
};
type ReceiptReader = (
  attempt: Readonly<PendingAttemptRecord>,
  signal: AbortSignal,
) => Promise<ReceiptEvidence | undefined>;
type RecoveryJob = {
  attempt: Readonly<PendingAttemptRecord>;
  notify: (update: RecoveryUpdate) => void;
  due: number;
  retries: number;
  controller?: AbortController;
};

export const RECEIPT_LOOKUP_DEADLINE_MS = 10000;

// Slow reloads can outlast inclusion estimates. Restore the newest order
// through the same deadline used for checking a missing transaction.
export const UNFOUND_AFTER_MS = 30_000;

export function splitRecovery(records: PendingAttemptRecord[], now = Date.now()) {
  const history = records
    .filter(record => ['approve', 'buy', 'sell'].includes(record.action))
    .sort((a, b) => b.submittedAt - a.submittedAt);
  const active = history.length && now - history[0].submittedAt < UNFOUND_AFTER_MS
    ? history.shift() : undefined;
  return { active, history };
}

let activeReaders = 0;
const schedulers = new Set<ReceiptRecoveryScheduler>();

export class ReceiptRecoveryScheduler {
  private readonly jobs = new Map<string, RecoveryJob>();
  private timer?: ReturnType<typeof setTimeout>;
  private readonly quarantine = new Set<string>();
  private closed = false;

  constructor(
    private readonly read: ReceiptReader,
    private readonly observe?: (observation: RecoveryObservation) => void,
  ) {
    schedulers.add(this);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.visibility);
  }

  watch(
    attempt: PendingAttemptRecord,
    notify: (update: RecoveryUpdate) => void,
  ): () => void {
    if (this.closed) throw new Error('recovery_closed');
    const normalized = restorePending(
      serializePending([attempt], attempt.from, Date.now()),
      attempt.from,
      Date.now(),
    );
    if (
      normalized.corrupt ||
      normalized.records.length !== 1 ||
      (attempt.nonce !== undefined &&
        (!Number.isSafeInteger(attempt.nonce) || attempt.nonce < 0))
    )
      throw new Error('invalid_pending_attempt');
    const key = attempt.txHash.toLowerCase();
    if (this.quarantine.has(key))
      throw new EvidenceIntegrityError('attempt_quarantined');
    if (this.jobs.has(key)) throw new Error('attempt_already_watched');
    if (this.jobs.size >= 200) throw new Error('recovery_queue_full');
    const job: RecoveryJob = {
      attempt: Object.freeze({ ...normalized.records[0] }),
      notify,
      due: Date.now(),
      retries: 0,
    };
    this.jobs.set(key, job);
    this.pump();
    return () => {
      if (this.jobs.get(key) !== job) return;
      this.jobs.delete(key);
      job.controller?.abort();
      this.pump();
    };
  }

  wake(txHash: string): void {
    const job = this.jobs.get(txHash.toLowerCase());
    if (!job || job.controller) return;
    job.due = Date.now();
    this.observe?.({
      kind: 'wake',
      txHash: job.attempt.txHash,
      at: Date.now(),
      monotonicMs: performance.now(),
      activeReaders,
      retries: job.retries,
    });
    this.pump();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    for (const job of this.jobs.values()) job.controller?.abort();
    this.jobs.clear();
    this.quarantine.clear();
    schedulers.delete(this);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibility);
  }

  private visibility = () => {
    for (const job of this.jobs.values()) job.due = Date.now();
    this.pump();
  };

  private pump(): void {
    clearTimeout(this.timer);
    if (this.closed || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    const now = Date.now();
    for (const [key, job] of this.jobs) {
      if (activeReaders >= 4) return;
      if (job.controller || job.due > now) continue;
      job.controller = new AbortController();
      activeReaders++;
      this.observe?.({
        kind: 'read_start',
        txHash: job.attempt.txHash,
        at: Date.now(),
        monotonicMs: performance.now(),
        activeReaders,
        retries: job.retries,
      });
      void this.check(key, job);
    }
    const due = [...this.jobs.values()]
      .filter((job) => !job.controller)
      .map((job) => job.due);
    if (due.length)
      this.timer = setTimeout(
        () => this.pump(),
        Math.max(1, Math.min(...due) - Date.now()),
      );
  }

  private async check(key: string, job: RecoveryJob): Promise<void> {
    const started = Date.now();
    const controller = job.controller!;
    let receipt: ReceiptEvidence | undefined;
    let error: unknown;
    let state: RecoveryUpdate['state'] = attemptState(job.attempt, Date.now());
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      deadline = setTimeout(() => {
        controller.abort(
          new Error('Receipt lookup timed out; outcome remains unknown'),
        );
      }, RECEIPT_LOOKUP_DEADLINE_MS);
      receipt = await this.read(job.attempt, controller.signal);
      controller.signal.throwIfAborted();
      try {
        state = attemptState(job.attempt, Date.now(), receipt);
      } catch {
        throw new EvidenceIntegrityError('invalid_receipt_evidence');
      }
    } catch (caught) {
      receipt = undefined;
      error = caught;
      state =
        caught instanceof EvidenceIntegrityError
          ? 'quarantined'
          : attemptState(job.attempt, Date.now());
    } finally {
      clearTimeout(deadline);
      activeReaders--;
      job.controller = undefined;
      this.observe?.({
        kind: 'read_end',
        txHash: job.attempt.txHash,
        at: Date.now(),
        monotonicMs: performance.now(),
        activeReaders,
        retries: job.retries,
        state,
      });
    }
    const admitted = !this.closed && this.jobs.get(key) === job;
    if (admitted) {
      if (state === 'quarantined') {
        this.jobs.delete(key);
        this.quarantine.add(key);
      } else if (
        state === 'confirmed_success' ||
        state === 'confirmed_reverted'
      )
        this.jobs.delete(key);
      else {
        const base = Math.min(10000, 500 * 2 ** Math.min(job.retries++, 5));
        // A missing receipt is normal. Pace starts, including RPC time, and
        // retain bounded backoff for outages and long-lived recovery jobs.
        const delayMs =
          !error && state !== 'delayed'
            ? Math.max(0, PAXEER_BLOCK_MS - (Date.now() - started))
            : Math.max(500, Math.min(10000, Math.floor(base * (0.8 + Math.random() * 0.4))));
        job.due = Date.now() + delayMs;
        this.observe?.({
          kind: 'retry_scheduled',
          txHash: job.attempt.txHash,
          at: Date.now(),
          monotonicMs: performance.now(),
          activeReaders,
          retries: job.retries,
          delayMs,
          state,
        });
        this.jobs.delete(key);
        this.jobs.set(key, job);
      }
    }
    for (const scheduler of schedulers) scheduler.pump();
    if (admitted && !this.closed)
      job.notify({ attempt: job.attempt, state, receipt, error });
  }
}
