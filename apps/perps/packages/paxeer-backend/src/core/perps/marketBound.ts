import { openToleranceBps } from "./openTolerance";

const BPS = 10_000n;

export function toleranceBound(
  markPrice: bigint,
  isLong: boolean,
  bps: number,
): bigint {
  const slip = BigInt(bps);
  return (markPrice * (isLong ? BPS + slip : BPS - slip)) / BPS;
}

export function slippageRefusalText(slippage: unknown): string {
  const tolerance = openToleranceBps(slippage) / 100;
  const allowMore =
    tolerance < 3 ? " Allow more or use a limit order." : " Use a limit order.";
  return `The nearest price in the book is further from the mark price than the ${tolerance}% allowed. Nothing was sent. Try again in a moment.${allowMore}`;
}
