import { classifyError } from "../errors/classify";

export const closeOutOfReachText =
  "No order in the book is close enough to the mark price to fill this close right now. The position is unchanged. Try again in a moment.";

export const closeEmptyBookText =
  "The book has no order on the other side to fill this close right now. The position is unchanged. Try again in a moment.";

export function readableCloseFailure(raw: unknown): unknown {
  const classified = classifyError(raw);
  const message =
    classified.code === "TRADE_SLIPPAGE_EXCEEDED"
      ? closeOutOfReachText
      : classified.code === "TRADE_INSUFFICIENT_LIQUIDITY"
        ? closeEmptyBookText
        : null;
  if (message === null) return raw;
  return Object.assign(new Error(), classified, {
    message,
    suggestedFix: null,
    cause: raw,
  });
}
