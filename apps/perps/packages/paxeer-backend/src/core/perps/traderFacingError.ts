import { makeError } from "../errors/classify";
import { formatUnits } from "viem";
import Decimal from "decimal.js";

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

export function minimumOrderValueText(lotSize: bigint): string {
  const value = new Decimal(formatUnits(lotSize, 18))
    .toDecimalPlaces(6)
    .toFixed();
  return `The smallest order is ${value} USDL.`;
}

export function isConfirmationDismissal(error: unknown): boolean {
  return error === undefined || error === "cancel";
}
