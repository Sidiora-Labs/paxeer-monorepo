import { traderFacingError } from "./traderFacingError";

export interface CloseSizeInput {
  sizeBase: bigint;
  sizeUsdAtMark: bigint;
  lotSize: bigint;
  quantity: bigint;
}

export type CloseSizePlan =
  | { whole: true }
  | { whole: false; targetBase: bigint; closeSizeUsd: bigint };

export function planCloseSize(input: CloseSizeInput): CloseSizePlan {
  const { sizeBase, sizeUsdAtMark, lotSize, quantity } = input;
  if (sizeBase <= 0n || sizeUsdAtMark <= 0n)
    throw traderFacingError("This position is no longer available.");
  if (lotSize <= 0n)
    throw traderFacingError("This market's order limits are unavailable.");
  const tolerance = 10n ** 10n;
  if (quantity > sizeBase + tolerance)
    throw traderFacingError("The close quantity is larger than this position.");
  if (quantity > sizeBase - tolerance) return { whole: true };
  const targetBase = (quantity / lotSize) * lotSize;
  if (targetBase <= 0n)
    throw traderFacingError(
      "Close quantity is below the smallest size of this market.",
    );
  const bufferedSize =
    ((2n * targetBase + lotSize) * sizeUsdAtMark) / (2n * sizeBase);
  return {
    whole: false,
    targetBase,
    closeSizeUsd: bufferedSize > sizeUsdAtMark ? sizeUsdAtMark : bufferedSize,
  };
}
