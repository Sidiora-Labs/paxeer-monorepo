import { OrderSide, OrderType } from "@paxeer-network/types";

/** Resting prices within this distance are common and do not need another press. */
export const LIMIT_PRICE_FAR_DISTANCE_PERCENT = 20;

export const formatWarningPrice = (value: number, dp = 8) =>
  new Intl.NumberFormat("en-US", {
    maximumFractionDigits: dp,
  }).format(value);

export type LimitPriceWarning = {
  unavailable: boolean;
  crossing: boolean;
  far: boolean;
  price: number;
  markPrice: number;
  distancePercent: number;
};

export type LimitPriceWarningMessage = {
  key: "unavailable" | "crossing" | "far" | "farCrossing";
  values?: {
    price: string;
    markPrice: string;
    distance: string;
  };
};

/** Select the single warning shown to a trader, with far taking precedence. */
export function getLimitPriceWarningMessage(
  warning: LimitPriceWarning | null | undefined,
  quoteDp = 8,
): LimitPriceWarningMessage | null {
  if (!warning) return null;
  if (warning.unavailable) return { key: "unavailable" };

  const values = {
    price: formatWarningPrice(warning.price, quoteDp),
    markPrice: formatWarningPrice(warning.markPrice, quoteDp),
    distance: warning.distancePercent.toFixed(2),
  };
  if (warning.far) {
    return { key: warning.crossing ? "farCrossing" : "far", values };
  }
  if (warning.crossing) return { key: "crossing", values };
  return null;
}

export function getLimitPriceWarning(input: {
  orderType?: OrderType | string;
  side?: OrderSide | string;
  orderPrice?: string | number | null;
  markPrice?: number | null;
}): LimitPriceWarning | null {
  if (String(input.orderType).toUpperCase() !== OrderType.LIMIT) return null;
  const price = Number(input.orderPrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  const markPrice = Number(input.markPrice);
  if (!Number.isFinite(markPrice) || markPrice <= 0) {
    return {
      unavailable: true,
      crossing: false,
      far: false,
      price,
      markPrice: 0,
      distancePercent: 0,
    };
  }
  const distancePercent = (Math.abs(price - markPrice) / markPrice) * 100;
  const side = String(input.side).toUpperCase();
  return {
    unavailable: false,
    crossing:
      (side === OrderSide.BUY && price > markPrice) ||
      (side === OrderSide.SELL && price < markPrice),
    far: distancePercent > LIMIT_PRICE_FAR_DISTANCE_PERCENT,
    price,
    markPrice,
    distancePercent,
  };
}
