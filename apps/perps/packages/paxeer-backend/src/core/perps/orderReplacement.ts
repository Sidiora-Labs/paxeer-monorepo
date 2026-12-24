import { formatUnits, parseUnits } from "viem";
import { minimumOrderValueText, traderFacingError } from "./traderFacingError";

const WAD = 10n ** 18n;
const USDL_SCALE = 10n ** 12n;
const PPM = 1_000_000n;

export type ReplacementRequest = {
  quantity: string | number;
  price: string | number;
  triggerPrice?: string | number;
};

export type ExistingOrderDetails = {
  active: boolean;
  isLong: boolean;
  orderType: number;
  timeInForce: number;
  reduceOnly: boolean;
  marketId: bigint;
  limitPrice: bigint;
  triggerPrice: bigint;
  sizeBase: bigint;
  filledBase: bigint;
  leverage: bigint;
  collateralToken: `0x${string}`;
};

export type ReplacementMarket = {
  tickSize: bigint;
  lotSize: bigint;
};

export type ReplacementPlan = {
  orderType: number;
  quantity: bigint;
  filledQuantity: bigint;
  sizeUsd: bigint;
  collateralAmount: bigint;
  limitPrice: bigint;
  triggerPrice: bigint;
  leverage: bigint;
  marketId: bigint;
  isLong: boolean;
  timeInForce: number;
  reduceOnly: boolean;
  collateralToken: `0x${string}`;
};

/** Validate every replacement input before the old order is cancelled. */
export function planOrderReplacement(input: {
  existing: ExistingOrderDetails;
  request: ReplacementRequest;
  market: ReplacementMarket;
  availableCollateral: bigint;
  oldCollateralAmount: bigint;
  takerBps: number;
}): ReplacementPlan {
  const { existing, request, market } = input;
  if (!existing.active)
    throw traderFacingError("This order is no longer open.");
  if (existing.orderType !== 0 && existing.orderType !== 1)
    throw traderFacingError("Only resting limit orders can be edited.");
  if (market.tickSize <= 0n || market.lotSize <= 0n)
    throw traderFacingError("This market's order limits are unavailable.");
  const requestedQuantity = parseUnits(String(request.quantity), 18);
  const remaining = existing.sizeBase - existing.filledBase;
  if (remaining <= 0n)
    throw traderFacingError("This order has already been filled.");
  const quantity = requestedQuantity;
  if (quantity <= 0n)
    throw traderFacingError("Order quantity must be positive.");
  const limitPrice = parseUnits(String(request.price), 18);
  if (limitPrice <= 0n || limitPrice % market.tickSize !== 0n)
    throw traderFacingError("Order price must follow the market price step.");
  const triggerPrice =
    existing.orderType === 1
      ? parseUnits(String(request.triggerPrice ?? request.price), 18)
      : 0n;
  if (
    existing.orderType === 1 &&
    (triggerPrice <= 0n || triggerPrice % market.tickSize !== 0n)
  )
    throw traderFacingError("Trigger price must follow the market price step.");
  const requestedSizeUsd = (quantity * limitPrice) / WAD;
  if (requestedSizeUsd < market.lotSize)
    throw traderFacingError(minimumOrderValueText(market.lotSize));
  // The normal limit-order path rounds notional up to the venue lot before
  // sending. Keep the entered base quantity while applying the same bound.
  const sizeUsd =
    ((requestedSizeUsd + market.lotSize - 1n) / market.lotSize) *
    market.lotSize;
  if (sizeUsd < market.lotSize)
    throw traderFacingError(minimumOrderValueText(market.lotSize));
  // The fee tier has half basis points (4.5), so count in millionths.
  const takerPpm = Math.round(input.takerBps * 100);
  if (
    existing.leverage <= 0n ||
    !Number.isSafeInteger(takerPpm) ||
    takerPpm < 0
  )
    throw traderFacingError("Order funding parameters are invalid.");
  const initialMargin = (sizeUsd * WAD) / existing.leverage;
  const fee = (sizeUsd * BigInt(takerPpm) + PPM - 1n) / PPM;
  const collateralAmount = (initialMargin + fee + USDL_SCALE - 1n) / USDL_SCALE;
  if (input.availableCollateral + input.oldCollateralAmount < collateralAmount)
    throw traderFacingError(
      "There is not enough deposited USDL for this change. Deposit first, or enter a smaller order.",
    );
  return {
    orderType: existing.orderType,
    quantity,
    filledQuantity: existing.filledBase,
    sizeUsd,
    collateralAmount,
    limitPrice,
    triggerPrice,
    leverage: existing.leverage,
    marketId: existing.marketId,
    isLong: existing.isLong,
    timeInForce: existing.timeInForce,
    reduceOnly: existing.reduceOnly,
    collateralToken: existing.collateralToken,
  };
}

export function replacementQuantityText(quantity: bigint): string {
  return formatUnits(quantity, 18);
}

export function replacementAfterCancel(
  plan: ReplacementPlan,
  observedFilledQuantity: bigint,
): { place: boolean; filledDuringCancel: bigint } {
  const filledDuringCancel =
    observedFilledQuantity > plan.filledQuantity
      ? observedFilledQuantity - plan.filledQuantity
      : 0n;
  return { place: filledDuringCancel === 0n, filledDuringCancel };
}
