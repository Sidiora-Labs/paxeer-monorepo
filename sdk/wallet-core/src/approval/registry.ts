import {
  approvalFacts,
  ApprovalRejectedError,
  type ConfirmRequest,
  type WalletTransaction,
  reviewedFacts,
  registrationCovers,
  type ApprovalFacts,
  type ReviewedRequest,
} from './request.js';

export const APPROVAL_REGISTRATION_MS = 60000;
export const APPROVAL_INERT_MS = 600;

export async function confirmEmbeddedRequest(
  request: ConfirmRequest,
  confirm: (request: ConfirmRequest) => Promise<boolean>,
  delegate?: (request: ConfirmRequest) => boolean | Promise<boolean>
): Promise<boolean> {
  if (
    request.method === 'eth_sendTransaction' ||
    request.method === 'paxeer_sendTransactionReceipted'
  ) {
    const approved = await confirm({ method: 'eth_sendTransaction', params: request.params });
    if (!approved) return false;
  }
  return delegate ? delegate(request) : true;
}

export class ApprovalRegistrationError extends Error {
  readonly code = 'registration_end_invalid';

  constructor() {
    super('The approval registration end must be a finite number.');
    this.name = 'ApprovalRegistrationError';
  }
}

export interface ReviewedTransaction {
  readonly account: string;
  readonly transaction: WalletTransaction;
}

export type ReviewedBuild = (
  | ReviewedTransaction
  | {
      readonly account: string;
      readonly transactions: readonly (
        | WalletTransaction
        | { readonly transaction: WalletTransaction }
      )[];
    }
) & {
  readonly chainId?: number;
  readonly expiresAt?: number;
  readonly params?: { readonly deadline?: number };
  readonly quote?: { readonly network?: { readonly expiresAt: number } };
};

export function createReviewedRegistry(now: () => number = () => Date.now()) {
  const registrations: Array<{ facts: ApprovalFacts; until: number }> = [];
  const prune = (time: number) => {
    for (let index = registrations.length - 1; index >= 0; index -= 1) {
      if (registrations[index]!.until <= time) registrations.splice(index, 1);
    }
  };
  return {
    registerReviewed(
      build: ReviewedRequest | ReviewedBuild,
      options?: { until: number }
    ): () => void {
      const ends = [options?.until];
      if (!('kind' in build)) {
        ends.push(build.expiresAt, build.quote?.network?.expiresAt);
        if (build.params?.deadline !== undefined) ends.push(build.params.deadline * 1000);
      }
      if (ends.some((end) => end !== undefined && !Number.isFinite(end)))
        throw new ApprovalRegistrationError();
      const time = now();
      prune(time);
      const until = Math.min(
        time + APPROVAL_REGISTRATION_MS,
        ...ends.filter((end): end is number => end !== undefined)
      );
      if (!Number.isFinite(time) || until <= time) return () => {};
      const reviews: readonly ReviewedRequest[] =
        'kind' in build
          ? [build]
          : ('transactions' in build ? build.transactions : [build.transaction]).map((entry) => ({
              kind: 'transaction',
              account: build.account,
              transaction: 'transaction' in entry ? entry.transaction : entry,
            }));
      const facts = reviews.map(reviewedFacts);
      if (
        facts.some(
          (fact) =>
            !fact ||
            (!('kind' in build) &&
              build.chainId !== undefined &&
              fact.kind === 'transaction' &&
              fact.chainId !== build.chainId)
        )
      )
        return () => {};
      const entries = facts.map((fact) => ({ facts: fact!, until }));
      registrations.push(...entries);
      return () => {
        for (const entry of entries) {
          const index = registrations.indexOf(entry);
          if (index !== -1) registrations.splice(index, 1);
        }
      };
    },
    takeReviewed(tx: ConfirmRequest | ReviewedRequest | ReviewedTransaction): boolean {
      const time = now();
      prune(time);
      if (!Number.isFinite(time)) return false;
      const facts =
        'method' in tx
          ? approvalFacts(tx)
          : reviewedFacts('kind' in tx ? tx : { kind: 'transaction', ...tx });
      if (!facts) return false;
      const match = registrations.findIndex((entry) => registrationCovers(entry.facts, facts));
      if (match === -1) return false;
      registrations.splice(match, 1);
      return true;
    },
    clear(): void {
      registrations.length = 0;
    },
  };
}

const reviewedRegistry = createReviewedRegistry();
export const registerReviewed = reviewedRegistry.registerReviewed;
export const takeReviewed = reviewedRegistry.takeReviewed;

export interface WaitingApproval {
  readonly id: number;
  readonly request: ConfirmRequest;
  readonly facts: ApprovalFacts;
  readonly account?: ApprovalAccount;
}

export interface ApprovalAccount {
  readonly id: string;
  readonly name: string;
  readonly address: string;
}

export interface ApprovalAccounts {
  readonly accounts: readonly ApprovalAccount[];
  readonly activeAccount: ApprovalAccount | null;
}

export function createApprovalHost(now: () => number = Date.now) {
  let closed = false;
  let nextId = 0;
  let accounts: ApprovalAccounts | undefined;
  const registry = createReviewedRegistry(now);
  const queue: Array<{ current: WaitingApproval; resolve: (answer: boolean) => void }> = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const cancelAll = () => {
    registry.clear();
    const waiting = queue.splice(0);
    waiting.forEach((entry) => entry.resolve(false));
    if (waiting.length) notify();
  };
  return {
    cancelAll,
    setAccounts(next: ApprovalAccounts): void {
      const previous = accounts?.activeAccount;
      accounts = {
        accounts: next.accounts.map((account) => ({ ...account })),
        activeAccount: next.activeAccount ? { ...next.activeAccount } : null,
      };
      if (
        previous?.id !== accounts.activeAccount?.id ||
        previous?.address.toLowerCase() !== accounts.activeAccount?.address.toLowerCase()
      )
        cancelAll();
    },
    register(review: ReviewedRequest, options?: { until: number }): () => void {
      if (options !== undefined && !Number.isFinite(options.until))
        throw new ApprovalRegistrationError();
      if (closed) return () => {};
      const facts = reviewedFacts(review);
      if (!facts) return () => {};
      if (accounts && accounts.activeAccount?.address.toLowerCase() !== facts.account.toLowerCase())
        return () => {};
      return registry.registerReviewed(review, options);
    },
    confirm(request: ConfirmRequest): Promise<boolean> {
      if (closed) return Promise.resolve(false);
      const facts = approvalFacts(request);
      if (!facts) return Promise.resolve(false);
      const account = accounts?.activeAccount ?? undefined;
      if (accounts && account?.address.toLowerCase() !== facts.account.toLowerCase()) {
        const requested = accounts.accounts.find(
          (entry) => entry.address.toLowerCase() === facts.account.toLowerCase()
        );
        return Promise.reject(
          new ApprovalRejectedError(
            `Request for ${requested?.name ?? facts.account} refused: this account is not active.`
          )
        );
      }
      if (registry.takeReviewed(request)) return Promise.resolve(true);
      return new Promise((resolve) => {
        queue.push({ current: { id: ++nextId, request, facts, account }, resolve });
        if (queue.length === 1) notify();
      });
    },
    current(): WaitingApproval | null {
      return queue[0]?.current ?? null;
    },
    answer(id: number, answer: boolean): void {
      if (queue[0]?.current.id !== id) return;
      const entry = queue.shift();
      if (!entry) return;
      entry.resolve(answer === true);
      notify();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close(): void {
      if (closed) return;
      closed = true;
      cancelAll();
    },
  };
}
