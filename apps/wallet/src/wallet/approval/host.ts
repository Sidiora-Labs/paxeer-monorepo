import type { ConfirmRequest } from '@paxeer/wallet';
import {
  approvalFacts,
  reviewedFacts,
  registrationCovers,
  type ApprovalFacts,
  type ReviewedRequest,
} from './request';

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

export interface WaitingApproval {
  readonly id: number;
  readonly request: ConfirmRequest;
  readonly facts: ApprovalFacts;
}

export function createApprovalHost(now: () => number = Date.now) {
  let closed = false;
  let nextId = 0;
  const registrations: Array<{ facts: ApprovalFacts; until: number }> = [];
  const queue: Array<{ current: WaitingApproval; resolve: (answer: boolean) => void }> = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const cancelAll = () => {
    registrations.length = 0;
    const waiting = queue.splice(0);
    waiting.forEach((entry) => entry.resolve(false));
    if (waiting.length) notify();
  };
  return {
    cancelAll,
    register(review: ReviewedRequest, options?: { until: number }): () => void {
      if (options !== undefined && !Number.isFinite(options.until))
        throw new ApprovalRegistrationError();
      if (closed) return () => {};
      const facts = reviewedFacts(review);
      if (!facts) return () => {};
      const time = now();
      const until = Math.min(time + APPROVAL_REGISTRATION_MS, options?.until ?? Infinity);
      if (until <= time) return () => {};
      const registration = { facts, until };
      registrations.push(registration);
      return () => {
        const index = registrations.indexOf(registration);
        if (index !== -1) registrations.splice(index, 1);
      };
    },
    confirm(request: ConfirmRequest): Promise<boolean> {
      if (closed) return Promise.resolve(false);
      const facts = approvalFacts(request);
      if (!facts) return Promise.resolve(false);
      const time = now();
      for (let index = registrations.length - 1; index >= 0; index -= 1) {
        if (registrations[index].until <= time) registrations.splice(index, 1);
      }
      const match = registrations.findIndex((entry) => registrationCovers(entry.facts, facts));
      if (match !== -1) {
        registrations.splice(match, 1);
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        queue.push({ current: { id: ++nextId, request, facts }, resolve });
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
