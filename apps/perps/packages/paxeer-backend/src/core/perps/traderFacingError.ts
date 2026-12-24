import { makeError } from "../errors/classify";
import { formatUnits } from "viem";

/** Preserve copy written for traders while keeping technical details as cause. */
export function traderFacingError(message: string, cause?: unknown): Error {
  return Object.assign(
    new Error(message, { cause }),
    makeError("UNKNOWN", undefined, cause),
    {
      message,
      suggestedFix: null,
      isReportable: false,
    },
  );
}

export function minimumOrderValueText(): string {
  return "This order is too small for this market. Enter a larger amount.";
}

export function minimumQuantityText(lotSize: bigint, symbol: string): string {
  return `The smallest quantity is ${formatUnits(lotSize, 18)} ${symbol}.`;
}

export function isConfirmationDismissal(error: unknown): boolean {
  return error === undefined || error === "cancel";
}
