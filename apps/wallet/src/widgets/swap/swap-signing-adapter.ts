import type { UseSwapExecutionResult } from './useSwapExecution';
import type { SwapApproval } from './useSwapQuoteSelection';

// Task 22.44.223 (approval host): the swap review cannot register what it showed through
// `useReviewedRequest` yet. That interface takes one fully encoded transaction per registration
// (to, value, data, chainId, matched byte for byte), while the swap's transactions (an ERC-20
// approval that exists only when the on-chain allowance read at signing time is short, then one or
// more swap legs) are encoded inside the swap executor at signing time. Until the interface can take
// a reviewed swap, this keeps today's signing path.
export function signReviewedSwap(
  execution: UseSwapExecutionResult,
  approval: SwapApproval,
  balanceRaw: bigint | null
): Promise<void> {
  return execution.execute(
    approval.quote,
    approval.quote.tokenIn,
    approval.quote.tokenOut,
    approval.slippageBps,
    approval.recipient,
    balanceRaw
  );
}
