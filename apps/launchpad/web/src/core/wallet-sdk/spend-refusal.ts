import { PaxeerWalletError } from './embedded_sdk/embedded/sdk/types';

// EIP-1193 callers also need to recognize a cancelled confirmation through viem.
export class SpendRefusal extends Error {
  readonly code = 4001;
}

export class BatchFailed extends Error {}

export class RefusedAfterApproval extends BatchFailed {
  constructor(readonly reason: string, outcome: string, cause: unknown) {
    super(reason + ' ' + outcome, { cause });
  }
}

/** Only the embedded wallet can establish a pre-signing refusal. viem wraps it in cause. */
export function spendReason(error: unknown): string | RefusedAfterApproval | undefined {
  const seen = new Set<unknown>();
  while (error && typeof error === 'object' && !seen.has(error)) {
    if (error instanceof RefusedAfterApproval) return error;
    if (error instanceof SpendRefusal) return error.message;
    if (error instanceof PaxeerWalletError && error.code.startsWith('spend_')) {
      // The SDK synthesizes a transport message when the response omits one.
      const message = error.detail === undefined ? error.message : (error.detail as { message?: unknown } | null)?.message;
      if (typeof message === 'string' && message.trim() && message.length <= 200)
        return message;
      return error.code === 'spend_tx_limit' || error.code === 'spend_daily_limit'
        ? "This payment is over your wallet's limit."
        : 'This payment was not signed.';
    }
    seen.add(error);
    error = (error as { cause?: unknown }).cause;
  }
}

export function spendRefusal(error: unknown): string | undefined {
  const reason = spendReason(error);
  if (reason instanceof RefusedAfterApproval) return reason.message;
  if (reason !== undefined) return reason + ' Nothing was sent.';
}
