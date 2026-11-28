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
    throw new Error("Position is unavailable for this account.");
  if (lotSize <= 0n) throw new Error("Market order limits are invalid.");
  const tolerance = 10n ** 10n;
  if (quantity > sizeBase + tolerance)
    throw new Error("Close quantity exceeds this position.");
  if (quantity > sizeBase - tolerance) return { whole: true };
  const targetBase = (quantity / lotSize) * lotSize;
  if (targetBase <= 0n)
    throw new Error(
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
