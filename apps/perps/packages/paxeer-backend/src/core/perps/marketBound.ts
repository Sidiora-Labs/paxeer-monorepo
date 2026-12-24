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

export function slippageRefusalText(
  slippage: unknown,
  options?: { depositCompleted?: boolean; transactionSent?: boolean },
): string {
  const tolerance = openToleranceBps(slippage) / 100;
  const allowMore =
    tolerance < 3 ? " Allow more or use a limit order." : " Use a limit order.";
  const funding = options?.transactionSent
    ? "The order was sent, but the venue rejected it."
    : options?.depositCompleted
      ? "Your deposit went through and is in your trading balance, but no order was placed."
      : "Nothing was sent.";
  return `The nearest price in the book is further from the mark price than the ${tolerance}% allowed. ${funding} Try again in a moment.${allowMore}`;
}
