import type { SpendReview } from '@/core/wallet-sdk/embedded_sdk/embedded/spend';
import { orderKey, pendingSwaps, rememberTrade, finishTrade, rememberBatch } from './page-order';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { reviewOrder } from '@/core/wallet-sdk/embedded_sdk/embedded/order-review';
import { canReadPrice, maxAge, onPriceVisibility, priceUnavailable, renewAfter, retryPriceRead } from './quote-refresh';
import { cachedPermit, forgetPermit, permitValue, permitRouterAbi, readPermit, signPermit } from './permit';
import { BatchFailed, checkAtomic, finishRecovery, loadBatch, parseBatch, type BatchRecord, approvalCall, sendAtomic, sendOrder, batchOptions, withOrderGas } from "./order-wallet";
import { getAddress, maxUint256, encodeFunctionData, erc20Abi, type Hash } from 'viem';
import type { AccountScope } from '@/core/wallet-sdk/session';
import { isWalletRefusal, unclearTrade, UnclearTrade } from '../trade-copy';
import {
  approvalMayContinue,
  approvalPlan,
  approvalStepFingerprint,
  contextKey,
  executableQuote,
  minimumOutput,
  QuoteRequest,
  tradeLimits,
  type PendingAttemptRecord,
  type QuoteEnvelope,
  type RiskConsent,
  type TradeContext,
  type ReceiptEvidence,
} from './domain';
import {
  PendingAttemptStore,
  RECEIPT_LOOKUP_DEADLINE_MS,
  splitRecovery,
  UNFOUND_AFTER_MS,
  ReceiptRecoveryScheduler,
  type PendingStorage,
  type RecoveryUpdate,
} from './recovery';
import {
  ChainTradeProvider,
  EvidenceIntegrityError,
  transactionFingerprint,
  type ActualFill,
} from './providers';

function priceChanged(error: unknown) {
  return /slippage exceeded|insufficient.output|below.minimum|minimum_output_changed|price moved/i.test(failureReason(error));
}

const signingAccounts = new Set<string>();
const unresolvedAccounts = new Map<string, Map<string, number>>();

export type JourneyObservation = {
  kind:
    | 'quote_start'
    | 'quote_end'
    | 'completion'
    | 'duplicate_completion'
    | 'approval_submitted'
    | 'allowance_verified'
    | 'swap_submitted';
  at: number;
  monotonicMs: number;
  contextKey?: string;
  txHash?: string;
  action?: string;
  quoteId?: string;
  blockHeight?: string;
};

export interface JourneyState {
  quote?: QuoteEnvelope;
  staleQuote?: QuoteEnvelope;
  staleQuoteReason?: 'simulation' | 'submission' | 'movement';
  batch?: 'checking' | 'pending';
  quoteStatus?: 'idle' | 'requesting' | 'executable' | 'stale' | 'unavailable';
  quoteError?: string;
  signing: boolean;
  prompt?: 'approval' | 'permit' | 'order';
  attempts: readonly RecoveryUpdate[];
  integrityError?: string;
  storageError?: string;
  completion?: { attempt: PendingAttemptRecord; receipt: ReceiptEvidence; fill: ActualFill };
  replacement?: {
    original: string;
    replacement: string;
    changed?: { to: string; data: string; value: string };
    state: 'cancelled' | 'changed_action' | 'replacement_validated';
  };
}
export class TradeJourney {
  private readonly requests = new QuoteRequest();
  private readonly recovery: ReceiptRecoveryScheduler;
  private readonly store: PendingAttemptStore;
  private readonly updates = new Map<string, RecoveryUpdate>();
  private readonly watchStops = new Map<string, () => void>();
  private readonly completed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private context?: TradeContext;
  private quoteTimer?: ReturnType<typeof setTimeout>;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private refreshAfterSigning = false;
  private evidence?: AbortController;
  private homePending = false;
  reviewHead?: (signal: AbortSignal) => Promise<bigint> | undefined;
  get pending() {
    return this.homePending || this.state.signing || !!this.state.batch ||
      this.state.attempts.some(update => !update.receipt &&
        !['cancelled', 'replaced', 'changed_action'].includes(update.state));
  }
  setHomePending(value: boolean) {
    this.homePending = value;
    if (value) this.stopQuote();
    else this.resumeQuote();
  }
  private resumeQuote() {
    if (this.pending) return;
    if (this.refreshAfterSigning) {
      this.refreshAfterSigning = false;
      this.requote();
    } else if (this.state.quote || this.state.quoteStatus === 'requesting') {
      this.scheduleQuote(this.state.quote);
    }
  }
  warmIntent(tick = false) {
    if (this.closed || this.pending || !canReadPrice()) return;
    this.evidence ??= new AbortController();
    this.provider.warmIntent(this.evidence.signal, this.reviewHead, tick);
  }
  private reviewTimer?: ReturnType<typeof setInterval>;
  private syncReview() {
    clearInterval(this.reviewTimer);
    if (!this.provider.walletClient || !canReadPrice()) return;
    reviewOrder(this.account);
    this.reviewTimer = setInterval(() => reviewOrder(this.account), 15_000);
  }
  private stopRead?: () => void;
  private readonly stopVisibility: () => void;
  private closed = false;
  private readonly closing = new AbortController();
  private _state: JourneyState = { signing: false, attempts: [] };
  get state() {
    return this._state;
  }
  constructor(
    readonly provider: ChainTradeProvider,
    readonly account: string,
    private readonly storage: PendingStorage,
    private readonly onComplete?: (
      attempt: PendingAttemptRecord,
      receipt: ReceiptEvidence,
      fill?: ActualFill
    ) => void,
    private readonly observe?: (observation: JourneyObservation) => void
  ) {
    this.store = new PendingAttemptStore(storage, account);
    this.syncReview();
    this.stopVisibility = onPriceVisibility(() => {
      this.syncReview();
      if (!canReadPrice()) {
        this.stopEvidence();
        this.stopQuote();
        return;
      }
      if (!this.context || this.pending) return;
      const quote = this.state.quote;
      if (quote && Date.now() >= quote.expiresAt) {
        this.patch({ quote: undefined, quoteStatus: 'requesting' });
      }
      this.scheduleQuote(this.state.quote, true);
    });
    this.recovery = new ReceiptRecoveryScheduler((attempt, signal) =>
      provider.readReceipt(attempt, signal)
    );
    const restored = this.store.load();
    if (this.provider.walletClient && this.provider.deployment) {
      try {
        const batch = loadBatch(storage, this.batchKey, this.provider.deployment.router);
        if (batch && !pendingSwaps.get(orderKey(account, 125))?.waiting) {
          this.patch({ batch: 'pending' });
          void this.resumeBatch();
        }
      } catch { this.patch({ storageError: 'Corrupt batch storage' }); }
    }
    if (restored.corrupt)
      this.patch({
        storageError:
          'Some stored attempts are corrupt; valid attempts remain visible. Clear local recovery history before submitting.',
      });
    const { active: attempt, history } = splitRecovery(restored.records);
    if (attempt) {
      this.watch(attempt);
      if (attempt.replacementHash)
        void this.inspectReplacement(attempt.txHash, attempt.replacementHash as Hash).catch(
          (error) =>
            this.patch(
              error instanceof EvidenceIntegrityError
                ? { integrityError: error.message }
                : { quoteError: failureReason(error) }
            )
        );
    }
    if (history.length && !restored.corrupt) {
      const client = provider.publicClient;
      void this.store.prune(history, (hash, signal) =>
        client.scope({ signal }).getTransactionReceipt({ hash: hash as Hash }));
    }
  }

  actionOffered() { this.store.actionOffered(); }

  private forgetSettled(hash: string) {
    try {
      this.store.remove(hash);
    } catch (error) {
      this.patch({ storageError: `Unable to clear settled attempts: ${failureReason(error)}` });
    }
  }

  private get batchKey() { return this.store.key + ':batch'; }
  restoreBatch() {
    if (!this.closed && !this.state.batch) this.patch({ batch: 'pending' });
  }
  async resumeBatch() {
    if (this.closed || this.state.batch !== 'pending' || !this.provider.walletClient) return;
    this.patch({ batch: 'checking' });
    let record: string | null = null;
    try {
      record = this.storage.getItem(this.batchKey);
      const batch = parseBatch(record, this.provider.deployment.router);
      if (!batch || batch.action === 'swap') throw new Error('Missing batch');
      const hash = await checkAtomic(this.provider.walletClient, getAddress(this.account), batch.id, this.closing.signal, batch.sequential);
      if (this.closed) return;
      const fingerprint = transactionFingerprint(batch.call.to, batch.call.data);
      const existing = this.updates.get(hash.toLowerCase());
      if (existing && existing.attempt.actionFingerprint !== fingerprint) throw new Error('Order mismatch');
      if (!existing) {
        if (!batch.sequential) this.provider.atomicCalls.set(hash, batch.call.data);
        await this.register(hash, batch.action, fingerprint);
      }
      this.finishBatch(record);
    } catch (error) {
      if (error instanceof BatchFailed) {
        this.finishBatch(record);
        this.patch({ quoteError: error.message });
      } else this.patch({ batch: 'pending' });
    }
  }
  private finishBatch(record?: string | null) {
    rememberBatch(this.account, false);
    if (!this.state.storageError) {
      try { return this.patch({ batch: finishRecovery(this.storage, this.batchKey, record) }); }
      catch { this.patch({ storageError: 'Unable to clear batch storage.' }); }
    }
    this.patch({ batch: undefined });
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private patch(change: Partial<JourneyState>, deferNotification = false) {
    if (this.closed) return;
    // The signing path checks the exact object the user reviewed. A refresh
    // must never replace it between simulation and wallet dispatch.
    const wasPending = this.pending;
    this._state = { ...this._state, ...change };
    if (!wasPending && this.pending) this.stopQuote();
    if (wasPending && !this.pending) this.resumeQuote();
    if (deferNotification) {
      // A send can carry its own receipt. Let the recovery microtasks
      // settle before rendering a transient hash-only state.
      const pending = this._state;
      setTimeout(() => {
        if (!this.closed && this.state === pending)
          for (const listener of this.listeners) listener();
      }, 0);
    } else for (const listener of this.listeners) listener();
  }
  selectPreset(context: TradeContext) {
    const quote = this.provider.takePreset(context);
    if (!quote) return;
    this.stopQuote();
    this.context = Object.freeze({ ...context });
    this.patch({ quote, quoteStatus: 'executable', quoteError: undefined });
    this.scheduleQuote(quote);
    return quote;
  }
  private reviewBps?: number;
  setContext(context?: TradeContext, bps?: number) {
    const next = context ? contextKey(context) : undefined;
    const previous = this.context ? contextKey(this.context) : undefined;
    if (next === previous && this.reviewBps === bps) return;
    this.reviewBps = bps;
    this.context = context ? Object.freeze({ ...context }) : undefined;
    this.stopQuote();
    this.patch({
      quote: undefined,
      staleQuote: this._state.quote ?? this._state.staleQuote,
      staleQuoteReason: this._state.quote ? undefined : this._state.staleQuoteReason,
      quoteStatus: context ? 'requesting' : 'idle',
      quoteError: undefined,
    });
    if (!context || context.inputRaw <= 0n) return;
    this.scheduleQuote();
  }
  private stopEvidence() {
    this.evidence?.abort();
    this.evidence = undefined;
  }
  private stopQuote() {
    clearTimeout(this.quoteTimer);
    clearTimeout(this.expiryTimer);
    this.stopRead?.();
    this.stopRead = undefined;
    this.requests.cancel();
  }
  private scheduleQuote(quote?: QuoteEnvelope, immediate = false) {
    this.stopQuote();
    if (this.closed || !this.context || this.pending || !canReadPrice()) return;
    const now = Date.now();
    if (quote) {
      // A slow renewal can cross maxAge. Keep the reviewed price until
      // replacement, a reported read failure, or its actual expiry.
      this.expiryTimer = setTimeout(() => {
        if (this.state.quote === quote)
          this.patch({ quote: undefined, quoteStatus: 'unavailable', quoteError: priceUnavailable });
      }, Math.max(0, quote.expiresAt - now));
    }
    if (immediate) this.readPrice();
    else this.quoteTimer = setTimeout(() => this.readPrice(), quote ? Math.max(0, quote.quotedAt + renewAfter - now) : 0);
  }
  private readPrice() {
    const context = this.context;
    if (!context || this.closed || this.pending || !canReadPrice()) return;
    const key = contextKey(context);
    this.stopRead = retryPriceRead(async signal => {
      this.observe?.({ kind: 'quote_start', at: Date.now(), monotonicMs: performance.now(), contextKey: key });
      const quote = await this.requests.request(context, async () => {
        const release = this.store.startQuote();
        try {
          return await this.provider.readQuote(context, signal, this.reviewHead, this.reviewBps);
        } finally {
          release?.();
        }
      });
      this.observe?.({
        kind: 'quote_end', at: Date.now(), monotonicMs: performance.now(), contextKey: key,
        quoteId: quote?.quoteId, blockHeight: quote?.blockHeight.toString(),
      });
      if (!quote || Date.now() - quote.quotedAt >= maxAge) throw new Error('Invalid quote');
      return quote;
    }, quote => {
      this.patch({ quote, quoteStatus: 'executable', staleQuote: undefined, staleQuoteReason: undefined, quoteError: undefined });
      this.scheduleQuote(quote);
      // The press shares in-flight slot work even when price renewal stops.
      if (!this.pending && !this.closed && canReadPrice() && this.provider.prepareSlots) {
        this.evidence ??= new AbortController();
        this.provider.prepareSlots(quote.blockHeight, this.evidence.signal, quote.quotedAt);
      }
    }, () => {
      clearTimeout(this.expiryTimer);
      this.patch({ quote: undefined, staleQuote: undefined, quoteStatus: 'unavailable', quoteError: priceUnavailable });
    });
  }
  requote() {
    if (!this.context || this.closed) return;
    if (this.pending) {
      this.refreshAfterSigning = true;
      return;
    }
    const quote = this.state.quote;
    if (quote && Date.now() < quote.expiresAt) {
      this.scheduleQuote(quote, true);
      return;
    }
    this.patch({
      quote: undefined, quoteStatus: 'requesting', quoteError: undefined,
      staleQuote: quote && Date.now() >= quote.expiresAt ? quote : undefined,
      staleQuoteReason: undefined,
    });
    this.scheduleQuote();
  }
  private assertContext(context: TradeContext, scope: AccountScope) {
    if (
      this.closed ||
      !this.context ||
      contextKey(this.context) !== contextKey(context) ||
      scope.signal.aborted ||
      scope.account.toLowerCase() !== this.account.toLowerCase()
    )
      throw new Error('Context changed; review again');
    this.provider.session?.assertCurrent(scope, true);
  }
  private assertNoUnresolved() {
    if (
      this.state.batch || this.storage.getItem(this.batchKey) ||
      signingAccounts.has(this.account.toLowerCase()) ||
      [...(unresolvedAccounts.get(this.account.toLowerCase())?.values() ?? [])].some(until => until > Date.now()) ||
      [...this.updates.values()].some(
        (update) =>
          !update.receipt && !['cancelled', 'replaced', 'changed_action'].includes(update.state)
      )
    )
      throw new Error(
        'An unresolved transaction requires receipt recovery before another submission'
      );
  }
  private ensureCapacity() {
    if (this.updates.size >= 200 && [...this.updates.values()].every((update) => !update.receipt))
      throw new Error(
        'Recovery history contains 200 unresolved attempts; resolve an existing attempt first'
      );
  }
  adopt(attempt: PendingAttemptRecord) {
    if (this.closed || this.account.toLowerCase() !== attempt.from.toLowerCase() ||
        this.updates.has(attempt.txHash.toLowerCase())) return;
    this.watch(attempt);
  }
  private readonly direct = new Set<string>();
  private async register(
    hash: Hash,
    action: string,
    fingerprint: string
  ): Promise<PendingAttemptRecord> {
    const attempt: PendingAttemptRecord = {
      version: 1,
      intentId: crypto.randomUUID(),
      chainId: 125,
      from: this.account,
      txHash: hash,
      submittedAt: Date.now(),
      action,
      actionFingerprint: fingerprint,
      innerCall: this.provider.atomicCalls?.get(hash),
    };
    rememberTrade(attempt);
    if (this.closed) {
      const owner = this.account.toLowerCase(),
        unresolved = unresolvedAccounts.get(owner) ?? new Map<string, number>();
      unresolved.set(hash.toLowerCase(), attempt.submittedAt + UNFOUND_AFTER_MS);
      unresolvedAccounts.set(owner, unresolved);
      this.store.save(attempt);
      return attempt;
    }
    this.watch(attempt);
    try {
      this.store.save(attempt);
    } catch (error) {
      this.patch({
        storageError: `Signed transaction ${hash} retained in this session; local persistence unavailable: ${failureReason(error)}`,
      });
    }
    // Publish Sent first. Capture the nonce while the wallet's original
    // hash is still visible, independently of the receipt poll.
    if (!attempt.innerCall && !this.direct.has(hash))
      void this.rememberNonce(attempt).catch(() => {});

    return attempt;
  }
  private async rememberNonce(attempt: PendingAttemptRecord) {
    const tx = await this.provider.publicClient.getTransaction({ hash: attempt.txHash as Hash });
    if (!tx.to || tx.hash.toLowerCase() !== attempt.txHash.toLowerCase() ||
        tx.from.toLowerCase() !== attempt.from.toLowerCase() ||
        transactionFingerprint(tx.to, tx.input, tx.value) !== attempt.actionFingerprint)
      throw new EvidenceIntegrityError('original_action_mismatch');
    this.provider.rememberSubmission?.(tx);
    const current = this.store.load().records.find(record => record.txHash === attempt.txHash);
    if (current && !current.replacementHash && current.nonce === undefined)
      this.store.save({ ...current, nonce: tx.nonce });
    return tx.nonce;
  }
  private readonly searching = new Set<string>();
  private async findReplacement(attempt: PendingAttemptRecord) {
    const key = attempt.txHash.toLowerCase();
    if (this.searching.has(key) || attempt.innerCall || this.closed) return;
    this.searching.add(key);
    try {
      const saved = this.store.load().records.find(record => record.txHash === attempt.txHash);
      if (!saved || saved.replacementHash) return;
      const nonce = saved.nonce ?? await this.rememberNonce(saved);
      const client = this.provider.publicClient.scope({ signal: this.closing.signal });
      const address = getAddress(saved.from);
      // Locate the first block consuming this nonce, even across a reload
      // or a long gap between polls. Only fetch one full block.
      if (await client.getTransactionCount({ address }) <= nonce) return;
      let high = await client.getBlockNumber({ cacheTime: 0 });
      let low = 0n;
      while (high > low) {
        const mid = (low + high) / 2n;
        if (await client.getTransactionCount({ address, blockNumber: mid }) > nonce) high = mid;
        else low = mid + 1n;
      }
      const block = await client.getBlock({ blockNumber: high, includeTransactions: true });
      const found = block.transactions.find(tx => tx.from.toLowerCase() === address.toLowerCase() && tx.nonce === nonce);
      if (found && found.hash.toLowerCase() !== key && !this.closed && this.watchStops.has(key) &&
          !this.updates.get(key)?.receipt) await this.inspectReplacement(key, found.hash);
    } finally {
      this.searching.delete(key);
    }
  }
  private watch(attempt: PendingAttemptRecord) {
    if (this.updates.size >= 200) {
      const oldest = [...this.updates.values()]
        .filter((update) => !!update.receipt)
        .sort((a, b) => a.attempt.submittedAt - b.attempt.submittedAt)[0];
      if (oldest) {
        const key = oldest.attempt.txHash.toLowerCase();
        this.updates.delete(key);
        this.watchStops.delete(key);
      }
    }
    const owner = this.account.toLowerCase();
    const key = attempt.txHash.toLowerCase();
    const unresolved = unresolvedAccounts.get(owner) ?? new Map<string, number>();
    unresolvedAccounts.set(owner, unresolved);
    this.updates.set(key, { attempt, state: 'submitted' });

    // Missing receipts alone cannot distinguish a dropped hash from a
    // transaction still in the mempool (for instance while mining is paused).
    const checkPending = async () => {
      let pending = false;
      try {
        const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(RECEIPT_LOOKUP_DEADLINE_MS)]);
        const tx = await this.provider.publicClient.scope({ signal }).getTransaction({ hash: attempt.txHash as Hash });
        pending = tx.blockNumber === null && tx.hash.toLowerCase() === key && tx.from.toLowerCase() === owner;
      } catch {
        // No positive evidence. Keep the record available to page() and recoverHash().
      }
      if (this.closed || !this.watchStops.has(key) || this.updates.get(key)?.receipt) return;
      if (pending) {
        unresolved.set(key, Date.now() + UNFOUND_AFTER_MS);
        expiry = setTimeout(checkPending, UNFOUND_AFTER_MS);
        return;
      }
      this.watchStops.get(key)?.();
      this.watchStops.delete(key);
      unresolved.delete(key);
      if (!unresolved.size) unresolvedAccounts.delete(owner);
      this.updates.delete(key);
      finishTrade(owner, key);
      this.patch({ attempts: [...this.updates.values()] });
    };
    const until = attempt.submittedAt + UNFOUND_AFTER_MS;
    unresolved.set(key, until);
    let expiry = setTimeout(checkPending, Math.max(0, until - Date.now()));
    let lookingUpNonce = false;
    const stop = this.recovery.watch(attempt, (update) => {
      this.updates.set(key, update);
      if (this.direct.has(attempt.txHash)) {
        if (update.receipt) {
          this.direct.delete(attempt.txHash);
          const first = update.receipt;
          // Let the receipt render before starting canonical reconciliation.
          setTimeout(() => {
            if (this.closed) return;
            void this.provider.readReceipt(attempt, this.closing.signal).then(result => {
              if (result && (result.status !== first.status || result.blockNumber !== first.blockNumber))
                throw new EvidenceIntegrityError('receipt_canonical_conflict');
            }).catch(error => {
              if (!this.closed && error instanceof EvidenceIntegrityError)
                this.patch({ integrityError: error.message, completion: undefined });
            });
          }, 0);
        } else if (!lookingUpNonce && !update.error) {
          lookingUpNonce = true;
          void this.rememberNonce(attempt).catch(() => {});
        }
      }
      if (!update.receipt && !update.error && Date.now() - attempt.submittedAt >= 2000)
        void this.findReplacement(attempt).catch(() => {});
      if (update.receipt) {
        finishTrade(owner, key);
        clearTimeout(expiry);
        const unresolved = unresolvedAccounts.get(owner);
        unresolved?.delete(key);
        if (!unresolved?.size) unresolvedAccounts.delete(owner);
      }
      if (update.error instanceof EvidenceIntegrityError)
        this.patch({ integrityError: update.error.message });
      this.patch({ attempts: [...this.updates.values()] });
      if (update.state === 'confirmed_reverted') this.forgetSettled(key);
      if (update.state === 'confirmed_success' && update.receipt) {
        const fill = this.provider.fills.get(key);
        if (fill)
          this.patch({ completion: { attempt: update.attempt, receipt: update.receipt, fill } });
        if (this.completed.has(key)) {
          this.forgetSettled(key);
          this.observe?.({
            kind: 'duplicate_completion',
            at: Date.now(),
            monotonicMs: performance.now(),
            txHash: key,
            action: attempt.action,
          });
          return;
        }
        const completionKey = `sidiora:completion:125:${this.account.toLowerCase()}`;
        try {
          const text = this.storage.getItem(completionKey);
          const claims: unknown = text ? JSON.parse(text) : [];
          if (
            !Array.isArray(claims) ||
            claims.length > 200 ||
            !claims.every(
              (c) =>
                c &&
                typeof c.hash === 'string' &&
                /^0x[0-9a-fA-F]{64}$/.test(c.hash) &&
                typeof c.action === 'string' &&
                c.action.length <= 64 &&
                Number.isSafeInteger(c.at) &&
                c.at >= 0 &&
                c.at <= Date.now()
            )
          )
            throw new Error('corrupt_completion_storage');
          const recent = claims.filter((c) => Date.now() - c.at <= 30 * 86400000);
          if (recent.some((c) => c.hash.toLowerCase() === key)) {
            this.observe?.({
              kind: 'duplicate_completion',
              at: Date.now(),
              monotonicMs: performance.now(),
              txHash: key,
              action: attempt.action,
            });
            if (this.completed.size >= 200)
              this.completed.delete(this.completed.values().next().value!);
            this.completed.add(key);
            this.forgetSettled(key);
            return;
          }
          this.storage.setItem(
            completionKey,
            JSON.stringify(
              [...recent, { hash: key, action: attempt.action, at: Date.now() }].slice(-200)
            )
          );
        } catch (error) {
          this.patch({
            storageError: `Confirmed chain result retained; local completion storage unavailable: ${failureReason(error)}`,
          });
          return;
        }
        if (this.completed.size >= 200)
          this.completed.delete(this.completed.values().next().value!);
        this.completed.add(key);
        this.forgetSettled(key);
        this.observe?.({
          kind: 'completion',
          at: Date.now(),
          monotonicMs: performance.now(),
          txHash: key,
          action: attempt.action,
          blockHeight: update.receipt.blockNumber.toString(),
        });
        try {
          this.onComplete?.(update.attempt, update.receipt, fill);
        } catch (error) {
          this.patch({
            quoteError: `Confirmed chain result retained; completion refresh failed: ${failureReason(error)}`,
          });
        }
      }
    });
    this.watchStops.set(key, () => { clearTimeout(expiry); stop(); });
    this.patch({ attempts: [...this.updates.values()] }, this.direct.has(attempt.txHash));
  }
  private wait(attempt: PendingAttemptRecord, scope: AccountScope): Promise<ReceiptEvidence> {
    return new Promise((resolve, reject) => {
      let hash = attempt.txHash.toLowerCase();
      const inspect = () => {
        if (scope.signal.aborted || this.closed) {
          finish();
          reject(new Error('Wallet changed; review again'));
          return;
        }
        let update = this.updates.get(hash);
        while (update?.state === 'replaced' && update.attempt.replacementHash) {
          hash = update.attempt.replacementHash.toLowerCase();
          update = this.updates.get(hash);
        }
        if (!update) {
          finish();
          reject(new Error('Approval not found. Check wallet activity before trying again.'));
          return;
        }
        if (update?.state === 'cancelled' || update?.state === 'changed_action') {
          finish();
          reject(new Error('Approval cancelled or changed in your wallet; review again'));
          return;
        }
        if (update?.error instanceof EvidenceIntegrityError) {
          finish();
          reject(update.error);
        } else if (update?.receipt) {
          finish();
          if (update.receipt.status === 'success') resolve(update.receipt);
          else reject(new Error('Approval reverted on chain'));
        }
      };
      const finish = () => {
        this.listeners.delete(inspect);
        scope.signal.removeEventListener('abort', inspect);
        this.closing.signal.removeEventListener('abort', inspect);
      };
      this.listeners.add(inspect);
      scope.signal.addEventListener('abort', inspect, { once: true });
      this.closing.signal.addEventListener('abort', inspect, { once: true });
      inspect();
    });
  }
  async prepareOrder(quote: QuoteEnvelope, bps: number, allowance: bigint, signal: AbortSignal, exact = false) {
    const context = quote.context;
    const wallet = this.provider.walletClient;
    if (!wallet) throw new Error('Connect a wallet to trade.');
    const minimum = minimumOutput(quote.outputRaw, bps);
    const review = this.provider.takeReview?.(quote, bps);
    const deadline = review?.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 360);
    const account = getAddress(context.sender);
    const token = getAddress(context.token);
    const { spender, router } = this.provider.deployment;
    const trade = { to: router, data: this.provider.swapData(context, minimum, deadline) };
    const needsApproval = !this.provider.deployment.callerPayment && allowance < context.inputRaw;
    const batch = needsApproval ? await batchOptions(wallet, account) : undefined;
    const mode = batch?.mode;
    const atomic = mode === 'atomic';
    const sequential = mode === 'sequential';
    const permit = needsApproval && !mode && !context.isBuy
      ? await readPermit(this.provider.publicClient.scope({ signal }), token, account)
      : undefined;
    const value = permitValue(context.inputRaw, exact);
    const approval = approvalCall(token, spender, atomic ? context.inputRaw : maxUint256);
    const check = async (scope: AccountScope, approving: boolean, simulation = approval) => {
      const current = await this.provider.checkOrder(
        context, minimum, deadline, signal, approving ? simulation : undefined, !!permit && simulation === approval, quote.blockHeight,
        batch?.gas ? trade : undefined,
      ).catch(error => {
        if (!signal.aborted && this.state.quote === quote && priceChanged(error)) {
          this.patch({ quote: undefined, staleQuote: quote, staleQuoteReason: 'movement', quoteStatus: 'stale' });
        }
        throw error;
      });
      this.assertContext(context, scope);
      signal.throwIfAborted();
      if (current.blockNumber < quote.blockHeight || this.state.quote !== quote ||
          !executableQuote(quote, context, Date.now()))
        throw new Error('Refresh the order price.');
      if (this.state.storageError || this.state.integrityError)
        throw new Error('Check recent trades before submitting.');
      return current;
    };
    signal.throwIfAborted();
    return { quote, atomic, sequential, permit: !!permit, permitReady: !!permit && !!cachedPermit(permit, value), bps, submit: async (scope: AccountScope, intent?: SpendReview) => {
      signal.throwIfAborted();
      this.assertContext(context, scope);
      if (this.state.quote !== quote || !executableQuote(quote, context, Date.now()))
        throw new Error('Refresh the order price.');
      if (this.state.storageError || this.state.integrityError) throw new Error('Check recent trades before submitting.');
      this.assertNoUnresolved();
      this.ensureCapacity();
      signingAccounts.add(this.account.toLowerCase());
      this.patch({ signing: true, quoteError: undefined });
      try {
        if (deadline <= BigInt(Math.floor(Date.now() / 1000)))
          throw new Error('Refresh the order price.');
        let inspection = !needsApproval && review ? review.info : await check(scope, needsApproval);
        let hash: Hash;
        let record: string | undefined;
        if (mode) {
          try {
            const calls = batch.gas
              ? [withOrderGas(approval, inspection.actionGas), withOrderGas(trade, inspection.nextGas)]
              : [approval, trade];
            hash = await sendAtomic(wallet, account, calls, id => {
              const batch: BatchRecord = { id, action: context.isBuy ? 'buy' : 'sell', call: trade, sequential };
              rememberBatch(this.account, true);
              this.patch({ batch: 'checking' });
              try {
                const text = JSON.stringify(batch);
                this.storage.setItem(this.batchKey, text);
                record = text;
              }
              catch { this.patch({ storageError: 'Batch sent. Local recovery storage unavailable. Check wallet activity.' }); }
            }, sequential, 'trade', intent, sequential ? AbortSignal.any([this.closing.signal, scope.signal]) : undefined);
          } catch (error) {
            if (error instanceof BatchFailed) this.finishBatch(record);
            else if (this.state.batch) this.patch({ batch: 'pending' });
            throw error;
          }
          if (atomic) this.provider.atomicCalls.set(hash, trade.data);
        } else {
          if (permit && inspection.allowance >= context.inputRaw) {
            inspection = await check(scope, false);
          } else if (permit) {
            if (!cachedPermit(permit, value)) this.patch({ prompt: 'permit' });
            const signed = await signPermit(wallet, permit, spender, value, intent);
            trade.data = encodeFunctionData({
              abi: permitRouterAbi, functionName: 'sellWithPermit',
              args: [getAddress(context.pool), context.inputRaw, minimum, deadline, signed],
            });
            // Recheck the reviewed quote and simulate the actual permit pull.
            inspection = await check(scope, true, trade);
          } else if (needsApproval) {
            this.patch({ prompt: 'approval' });
            const tx = await sendOrder(wallet, account, withOrderGas(approval, inspection.actionGas), 125, undefined, intent);
            const attempt = await this.register(tx, 'approve', transactionFingerprint(token, approval.data));
            const receipt = await this.wait(attempt, scope);
            const verified = await this.provider.readAllowance(context, receipt.blockNumber);
            this.assertContext(context, scope);
            signal.throwIfAborted();
            if (verified !== maxUint256) throw new Error('Approval was not confirmed.');
            // Keep the original minimum across approval. Never silently reprice.
            if (this.state.quote !== quote || !executableQuote(quote, context, Date.now()) ||
                deadline < BigInt(Math.floor(Date.now() / 1000) + 125))
              throw new Error('Refresh the order price.');
            inspection = await check(scope, false);
          }
          this.patch({ prompt: 'order' });
          hash = await sendOrder(wallet, account, withOrderGas(trade, inspection.actionGas), 125, 'trade', intent);
          if (permit) forgetPermit(permit, value);
        }
        const pools = this.provider.submittedPools;
        if (pools.size >= 200) pools.delete(pools.keys().next().value!);
        pools.set(hash, getAddress(context.pool));
        if (!mode && this.provider.rememberOrder) {
          this.provider.rememberOrder(hash, context, trade.data, minimum, inspection);
          this.direct.add(hash);
        }
        const attempt = await this.register(hash, context.isBuy ? 'buy' : 'sell', transactionFingerprint(router, trade.data));
        if (mode) this.finishBatch(record);
        return attempt;
      } finally {
        signingAccounts.delete(this.account.toLowerCase());
        this.patch({ signing: false, prompt: undefined }, this.direct.size > 0);
      }
    }};
  }
  async approve(scope: AccountScope, unlimited = false) {
    const context = this.context;
    if (!context || this._state.signing) throw new Error('No reviewed context');
    if (this._state.storageError || this._state.integrityError)
      throw new Error('Recovery integrity requires review');
    this.assertContext(context, scope);
    this.assertNoUnresolved();
    this.ensureCapacity();
    signingAccounts.add(this.account.toLowerCase());
    this.patch({ signing: true });
    try {
      const allowance = await this.provider.readAllowance(context);
      this.assertContext(context, scope);
      const target = unlimited ? (1n << 256n) - 1n : context.inputRaw;
      const reset = allowance < target && (await this.provider.requiresZeroReset(context, target));
      this.assertContext(context, scope);
      const { router, spender } = this.provider.deployment;
      const plan = approvalPlan(context, router, spender, allowance, reset, unlimited);
      for (let index = 0; index < plan.steps.length; index++) {
        this.assertContext(context, scope);
        const data = encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [spender, plan.steps[index]],
        });
        const hash = await this.provider.submitApproval(context, plan.steps[index], scope);
        const attempt = await this.register(
          hash,
          'approve',
          transactionFingerprint(context.token, data)
        );
        this.observe?.({
          kind: 'approval_submitted',
          at: Date.now(),
          monotonicMs: performance.now(),
          txHash: hash,
          contextKey: contextKey(context),
          action: 'approve',
        });
        const receipt = await this.wait(attempt, scope);
        const confirmedAttempt = this.updates.get(receipt.transactionHash.toLowerCase())?.attempt;
        if (!confirmedAttempt) throw new EvidenceIntegrityError('Approval receipt has no tracked attempt');
        this.assertContext(context, scope);
        const blockHeight = await this.provider.publicClient.getBlockNumber({ cacheTime: 0 });
        const allowanceRaw = await this.provider.readAllowance(context, blockHeight);
        this.assertContext(context, scope);
        const stepFingerprint = approvalStepFingerprint(plan, index);
        if (
          !approvalMayContinue(
            plan,
            context,
            { ...confirmedAttempt, actionFingerprint: stepFingerprint },
            receipt,
            {
              chainId: 125,
              account: this.account,
              token: context.token,
              spender,
              allowanceRaw,
              blockHeight,
              observedAt: Date.now(),
              approvalTxHash: receipt.transactionHash,
              stepFingerprint,
            },
            index
          )
        )
          throw new EvidenceIntegrityError('Refreshed allowance does not match approved amount');
        this.observe?.({
          kind: 'allowance_verified',
          at: Date.now(),
          monotonicMs: performance.now(),
          txHash: hash,
          contextKey: contextKey(context),
          blockHeight: blockHeight.toString(),
        });
      }
      this.requote();
    } finally {
      signingAccounts.delete(this.account.toLowerCase());
      this.patch({ signing: false });
    }
  }
  async swap(scope: AccountScope, bps = 100, consent?: RiskConsent) {
    const context = this.context,
      quote = this._state.quote;
    if (!context || !quote || this._state.signing) throw new Error('Fresh quote required');
    this.assertContext(context, scope);
    if (this._state.storageError || this._state.integrityError)
      throw new Error('Recovery integrity requires review');
    this.assertNoUnresolved();
    const latestApproval = [...this.updates.values()]
      .filter((update) => update.attempt.action === 'approve')
      .sort((a, b) => b.attempt.submittedAt - a.attempt.submittedAt)[0];
    if (latestApproval?.state === 'confirmed_reverted')
      throw new Error('Approval reverted; verify a new approval before spending');
    this.ensureCapacity();
    const admissionAt = Date.now();
    tradeLimits(quote, context, bps, Math.floor(admissionAt / 1000), 120, consent, admissionAt);
    signingAccounts.add(this.account.toLowerCase());
    this.patch({ signing: true });
    try {
      const reviewedAt = Date.now();
      const reviewed = tradeLimits(
        quote,
        context,
        bps,
        Math.floor(reviewedAt / 1000),
        120,
        consent,
        reviewedAt
      );
      let simulated = false;
      const data = this.provider.swapData(
        context,
        minimumOutput(quote.outputRaw, bps),
        BigInt(reviewed.deadlineUnix)
      );
      let hash: Hash;
      try {
        hash = await this.provider.submitSwap(
          context,
          reviewed.minimumOutputRaw,
          BigInt(reviewed.deadlineUnix),
          scope,
          { quote, assertCurrent: () => {
            this.assertContext(context, scope);
            if (this.state.quote !== quote) throw new Error('Refresh the order price.');
            simulated = true;
          } },
        );
      } catch (error) {
        // Keep the original quote transition independent of the displayed warning.
        if (spendRefusal(error) || isWalletRefusal(error instanceof UnclearTrade ? error.cause : error)) {
          if (this.context && executableQuote(quote, this.context, Date.now())) {
            this.patch({
              quote,
              staleQuote: undefined,
              staleQuoteReason: undefined,
              quoteStatus: 'executable',
              quoteError: failureReason(error),
            });
          } else {
            this.requote();
          }
        } else {
          this.patch({
            quote: undefined,
            staleQuote: quote,
            staleQuoteReason: simulated ? 'submission' : priceChanged(error) ? 'movement' : 'simulation',
            quoteStatus: 'stale',
            quoteError: error instanceof UnclearTrade ? unclearTrade : `${failureReason(error)}. Refresh quote before signing.`,
          });
        }
        throw error;
      }
      const attempt = await this.register(
        hash,
        context.isBuy ? 'buy' : 'sell',
        transactionFingerprint(context.router, data)
      );
      this.observe?.({
        kind: 'swap_submitted',
        at: Date.now(),
        monotonicMs: performance.now(),
        txHash: hash,
        contextKey: contextKey(context),
        action: attempt.action,
      });
      return attempt;
    } finally {
      signingAccounts.delete(this.account.toLowerCase());
      this.patch({ signing: false });
    }
  }
  async inspectReplacement(originalHash: string, replacementHash: Hash) {
    let original = this.store
      .load()
      .records.find((record) => record.txHash.toLowerCase() === originalHash.toLowerCase());
    if (!original) throw new Error('Unknown original attempt');
    if (original.nonce === undefined) {
      original = { ...original, nonce: await this.rememberNonce(original) };
    }
    const verified = await this.provider.replacement(original, replacementHash, this.closing.signal);
    if (this.closed) return;
    this.store.save({ ...original, replacementHash });
    const unresolved = unresolvedAccounts.get(this.account.toLowerCase());
    unresolved?.delete(originalHash.toLowerCase());
    finishTrade(this.account, originalHash);
    if (!unresolved?.size) unresolvedAccounts.delete(this.account.toLowerCase());
    const tx = await this.provider.publicClient.getTransaction({ hash: replacementHash });
    this.watchStops.get(originalHash.toLowerCase())?.();
    this.watchStops.delete(originalHash.toLowerCase());
    const prior = this.updates.get(originalHash.toLowerCase());
    if (prior)
      this.updates.set(originalHash.toLowerCase(), {
        ...prior,
        attempt: { ...prior.attempt, replacementHash },
        state: verified.cancelled ? 'cancelled' : verified.changed ? 'changed_action' : 'replaced',
      });
    this.patch({
      attempts: [...this.updates.values()],
      replacement: {
        original: originalHash,
        replacement: replacementHash,
        state: verified.cancelled
          ? 'cancelled'
          : verified.changed
            ? 'changed_action'
            : 'replacement_validated',
        changed: verified.changed
          ? { to: tx.to!, data: tx.input, value: tx.value.toString() }
          : undefined,
      },
    });
    if (!verified.changed) {
      if (this.updates.has(replacementHash.toLowerCase())) this.retry(replacementHash);
      else
        await this.register(
          replacementHash,
          original.action,
          transactionFingerprint(tx.to!, tx.input, tx.value)
        );
    }
  }
  async recoverHash(hash: Hash, action: 'approve' | 'buy' | 'sell') {
    if (this.closed || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('invalid_recovery_hash');
    const tx = await this.provider.publicClient.getTransaction({ hash });
    if (
      !tx.to ||
      tx.from.toLowerCase() !== this.account.toLowerCase() ||
      (await this.provider.publicClient.getChainId()) !== 125
    )
      throw new EvidenceIntegrityError('recovery_account_or_chain_mismatch');
    if (this.closed) return;
    if (this.updates.has(hash.toLowerCase())) {
      this.retry(hash);
      return;
    }
    this.ensureCapacity();
    await this.register(hash, action, transactionFingerprint(tx.to, tx.input, tx.value));
  }
  repairLocalHistory() {
    const loaded = this.store.load();
    this.store.clear();
    for (const record of loaded.records) this.store.save(record);
    this.patch({ storageError: undefined });
  }
  retry(hash: string) {
    this.recovery.wake(hash);
  }
  page(offset = 0) {
    return this.store.page(offset);
  }
  close() {
    this.closed = true;
    this.closing.abort();
    clearInterval(this.reviewTimer);
    this.stopVisibility();
    this.stopQuote();
    this.stopEvidence();
    this.recovery.close();
    for (const stop of this.watchStops.values()) stop();
    this.watchStops.clear();
    this.listeners.clear();
  }
}
export function failureReason(error: unknown): string {
  const refusal = spendRefusal(error);
  if (refusal) return refusal;
  if (error instanceof UnclearTrade) return unclearTrade;
  if (isWalletRefusal(error)) return 'User rejected the request.';
  if (error instanceof Error) {
    const detail =
      'shortMessage' in error && typeof error.shortMessage === 'string'
        ? error.shortMessage
        : error.message;
    return detail.slice(0, 600);
  }
  return 'Transaction provider unavailable';
}
