import type { ConfirmRequest } from '@paxeer/wallet';
import {
  approvalFacts,
  reviewedFacts,
  sameApproval,
  type ApprovalFacts,
  type ReviewedRequest,
} from './request';

export const APPROVAL_REGISTRATION_MS = 60000;

export interface WaitingApproval {
  readonly request: ConfirmRequest;
  readonly facts: ApprovalFacts;
}

export function createApprovalHost(now: () => number = Date.now) {
  let closed = false;
  const registrations: Array<{ facts: ApprovalFacts; time: number }> = [];
  const queue: Array<{ current: WaitingApproval; resolve: (answer: boolean) => void }> = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    register(review: ReviewedRequest): () => void {
      if (closed) return () => {};
      const facts = reviewedFacts(review);
      if (!facts) return () => {};
      const registration = { facts, time: now() };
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
        if (time - registrations[index].time >= APPROVAL_REGISTRATION_MS)
          registrations.splice(index, 1);
      }
      const match = registrations.findIndex((entry) => sameApproval(entry.facts, facts));
      if (match !== -1) {
        registrations.splice(match, 1);
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        queue.push({ current: { request, facts }, resolve });
        if (queue.length === 1) notify();
      });
    },
    current(): WaitingApproval | null {
      return queue[0]?.current ?? null;
    },
    answer(answer: boolean): void {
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
      registrations.length = 0;
      const waiting = queue.splice(0);
      waiting.forEach((entry) => entry.resolve(false));
      if (waiting.length) notify();
    },
  };
}
