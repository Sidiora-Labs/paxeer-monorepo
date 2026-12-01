import { DEFAULT_SLIPPAGE_BPS } from "./config";

export function openToleranceBps(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return DEFAULT_SLIPPAGE_BPS;
  }
  if (value < 0 || value > 3) {
    throw new Error("Slippage tolerance must be between 0 and 3 percent.");
  }
  return Math.round(value * 100);
}
