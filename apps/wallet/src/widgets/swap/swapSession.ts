'use client';

/**
 * The swap tab root owns every swap hook; the swap-review sheet (review and result pages) reads what it
 * publishes here. In memory only: nothing is stored, and a reload starts empty.
 */
import { useSyncExternalStore } from 'react';
import type { SwapBuild } from '@/lib/swap/build';
import type { SwapToken } from '@/lib/swap';
import type { UseSwapExecutionResult } from './useSwapExecution';
import type { SwapApproval } from './useSwapQuoteSelection';
import type { UseSwapQuotesResult } from './useSwapQuotes';

export type InfoTopic = 'impact' | 'fee' | 'slippage' | 'minimum';

export interface SwapSessionActions {
  /** Signs the live approval; resolves when the execution settles. */
  confirm(build: SwapBuild): Promise<void>;
  /** Leaves the review: unfreezes the quote. */
  cancel(): void;
  /** Refreshes the quote and freezes the new one for the review. */
  refreshQuote(): void;
  /** "Done": acknowledges the journal entry and clears the amount. */
  finish(): void;
  /** "Try again": clears the failed intent and refreshes the quote. */
  retry(): void;
  openInfo(topic: InfoTopic): void;
  toggleRate(): void;
  /** Marks the sheet as closing on purpose, so its pages do not redirect while they leave. */
  markLeaving(): void;
}

export interface SwapSession {
  /** The live, unexpired approval (null once it expires). */
  approval: SwapApproval | null;
  /** The approval the review shows; kept after expiry so the review can offer a refresh. */
  frozen: SwapApproval | null;
  quotes: UseSwapQuotesResult;
  execution: UseSwapExecutionResult;
  signing: boolean;
  refreezing: boolean;
  /** A swap was confirmed in this session. */
  sessionSwap: boolean;
  leaving: boolean;
  online: boolean;
  rateInverted: boolean;
  paxPrice: number | undefined;
  paxBalanceRaw: bigint | null;
  payToken: SwapToken;
  actions: SwapSessionActions;
}

let current: SwapSession | null = null;
const listeners = new Set<() => void>();

export function publishSwapSession(session: SwapSession | null): void {
  if (current === session) return;
  current = session;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = () => current;

/** The live session outside render (effects that must not act on a snapshot from before a publish). */
export function readSwapSession(): SwapSession | null {
  return current;
}

export function useSwapSession(): SwapSession | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
