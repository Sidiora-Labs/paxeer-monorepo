import { parseUnits } from "viem";
import { openToleranceBps } from "./core/perps/openTolerance";
import Decimal from "decimal.js";
import { PERPS_MARKETS, COLLATERAL_TOKENS } from "./core/perps/config";
import { toNativeSymbol } from "./nativeMetadata";
import {
  minimumQuantityText,
  traderFacingError,
} from "./core/perps/traderFacingError";
export type NativeOrder = {
  symbol: string;
  side: string;
  order_type?: string;
  type?: string;
  order_quantity?: string | number;
  quantity?: string | number;
  order_price?: string | number;
  trigger_price?: string | number;
  reduce_only?: boolean;
  leverage?: number;
  collateral_token?: string;
  native_position_id?: string | number;
  native_close_all?: boolean;
  native_quote_id?: string;
  native_agreement?: NativeAgreement;
  /** Collateral read after a close: the order is paid from it, never from the wallet. */
  native_free_collateral?: number;
  slippage?: number;
  order_type_ext?: string;
  visible_quantity?: string | number;
};
export function planNativeOrder(
  order: NativeOrder,
  markPrice: number,
  leverage: number,
  lotSize?: bigint,
) {
  const market = PERPS_MARKETS.find(
    (item) => item.symbol === toNativeSymbol(order.symbol),
  );
  if (!market)
    throw traderFacingError("This market is not available for trading.");
  const quantity = new Decimal(order.order_quantity ?? order.quantity ?? 0);
  const type = (order.order_type ?? order.type ?? "MARKET").toUpperCase();
  if (
    ![
      "MARKET",
      "LIMIT",
      "STOP_LIMIT",
      "STOP_LOSS_LIMIT",
      "TAKE_PROFIT_LIMIT",
    ].includes(type)
  )
    throw traderFacingError(
      "This order type is not available for this market.",
    );
  if (order.reduce_only && type !== "MARKET")
    throw traderFacingError(
      "Use the position TP/SL controls for a conditional close.",
    );
  if (order.order_type_ext)
    throw traderFacingError(
      "This execution instruction is not available for this market.",
    );
  if (order.visible_quantity !== undefined)
    throw traderFacingError("Hidden orders are not available on this market.");
  if (
    order.collateral_token &&
    !["USDC", COLLATERAL_TOKENS.usdc.address.toUpperCase()].includes(
      order.collateral_token.toUpperCase(),
    )
  )
    throw traderFacingError("Use USDL collateral for this order.");
  const side = order.side.toUpperCase();
  if (!["BUY", "SELL"].includes(side))
    throw traderFacingError("Choose Buy or Sell.");
  if (!quantity.isFinite() || quantity.lte(0))
    throw traderFacingError("Enter a positive order quantity.");
  if (
    !Number.isFinite(leverage) ||
    leverage < 1 ||
    leverage > (market.maxLeverage ?? 20)
  )
    throw traderFacingError("The leverage is above this market's limit.");
  const rawPrice = type === "MARKET" ? markPrice : (order.order_price ?? "");
  const price = new Decimal(rawPrice || 0);
  if (!price.isFinite() || price.lte(0))
    throw traderFacingError(
      type === "MARKET"
        ? "Wait for a fresh quote before submitting this order."
        : "Enter a positive order price.",
    );
  const quantityBase = parseUnits(quantity.toFixed(18), 18);
  if (lotSize !== undefined && lotSize > 0n && quantityBase < lotSize)
    throw traderFacingError(minimumQuantityText(lotSize, market.symbol));
  const notional = quantity.mul(price);
  const requestedSizeUsd = parseUnits(notional.toFixed(18), 18);
  const bufferedSizeUsd =
    type === "MARKET" && lotSize !== undefined && lotSize > 0n
      ? ((2n * quantityBase + lotSize) * parseUnits(price.toFixed(18), 18)) /
        (2n * 10n ** 18n)
      : requestedSizeUsd;
  const collateral = notional
    .div(leverage)
    .toDecimalPlaces(COLLATERAL_TOKENS.usdc.decimals, Decimal.ROUND_DOWN);
  if (collateral.lte(0))
    throw traderFacingError(
      "The collateral amount is below the smallest USDL unit.",
    );
  const trigger = new Decimal(
    order.trigger_price || order.order_price || price,
  );
  if (!trigger.isFinite() || trigger.lte(0))
    throw traderFacingError("Enter a positive trigger price.");
  return {
    marketId: BigInt(market.marketId),
    symbol: market.symbol,
    isLong: side === "BUY",
    type,
    slippageBps:
      type === "MARKET" ? openToleranceBps(order.slippage) : undefined,
    collateralToken: COLLATERAL_TOKENS.usdc.address,
    collateralAmount: parseUnits(
      collateral.toFixed(COLLATERAL_TOKENS.usdc.decimals),
      COLLATERAL_TOKENS.usdc.decimals,
    ),
    leverage: parseUnits(new Decimal(leverage).toFixed(18), 18),
    // Market orders are sized halfway into the requested lot. The chain floors
    // base units at its execution mark, so this absorbs a small mark increase.
    sizeUsd: bufferedSizeUsd,
    requestedSizeUsd,
    quantityBase,
    triggerPrice: parseUnits(trigger.toFixed(18), 18),
    limitPrice: parseUnits(price.toFixed(18), 18),
  };
}

const WAD = 10n ** 18n;
const USDL_SCALE = 10n ** 12n;
const PPM = 1_000_000n;

export class NativeInsufficientBalanceError extends Error {
  readonly submissionPhase = "preflight" as const;
  constructor() {
    super("Insufficient balance to place this order");
    this.name = "NativeInsufficientBalanceError";
  }
}

function collateralUnits(value: string | number | null | undefined): bigint {
  const amount = new Decimal(value ?? 0);
  if (!amount.isFinite() || amount.isNegative())
    throw new RangeError("Collateral must be finite and nonnegative.");
  return BigInt(amount.mul(1_000_000).floor().toFixed(0));
}

function fundingRates(leverage: number, takerBps: number) {
  if (!Number.isFinite(leverage) || leverage < 1)
    throw new RangeError("Leverage must be at least one.");
  const ppm = new Decimal(takerBps).mul(100);
  if (
    !ppm.isFinite() ||
    !ppm.isInteger() ||
    ppm.lt(0) ||
    ppm.gte(PPM.toString())
  )
    throw new RangeError("Taker rate must be a nonnegative rate below one.");
  return {
    leverage: parseUnits(new Decimal(leverage).toFixed(18), 18),
    takerPpm: BigInt(ppm.toFixed(0)),
  };
}

function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - 1n) / divisor;
}

export type NativeAgreement = {
  key: string;
  source: "wallet" | "split";
  amount: string;
  price: string;
  approval: boolean;
};

// The fixed allowance covers rounding in the venue. The movement allowance
// may be consumed between review and execution, never added a second time.
export const MARK_MOVE_BPS = 10n;
const BPS = 10_000n;
const ROUNDING_UNITS = 32n;

type MarketFunding = { isLong: boolean; slippageBps: number };
function fundingRatio(
  leverage: number,
  takerBps: number,
  market?: MarketFunding,
) {
  const rates = fundingRates(leverage, takerBps);
  const slip = BigInt(market?.slippageBps ?? 0);
  const margin = WAD * PPM * (market?.isLong ? BPS + slip : BPS);
  const fee = rates.leverage * rates.takerPpm * (BPS + slip);
  const loss = rates.leverage * PPM * slip;
  const movement = market ? rates.leverage * PPM * MARK_MOVE_BPS : 0n;
  return {
    rates,
    numerator: margin + fee + loss + movement,
    movement,
    denominator: rates.leverage * PPM * BPS * USDL_SCALE,
    fixed: market ? ROUNDING_UNITS : 0n,
  };
}

export function nativeOrderFunding(
  plan: Pick<ReturnType<typeof planNativeOrder>, "sizeUsd"> & {
    sizeUsdAtLimit?: bigint;
  } & Partial<
      Pick<
        ReturnType<typeof planNativeOrder>,
        "requestedSizeUsd" | "isLong" | "type" | "slippageBps"
      >
    >,
  freeMargin: number | null,
  walletBalance: string | undefined,
  leverage: number,
  takerBps: number,
) {
  const market =
    plan.type === "MARKET"
      ? {
          isLong: !!plan.isLong,
          slippageBps: plan.slippageBps ?? openToleranceBps(undefined),
        }
      : undefined;
  const { rates, numerator, denominator, movement, fixed } = fundingRatio(
    leverage,
    takerBps,
    market,
  );
  const sizeUsdAtMark = plan.requestedSizeUsd ?? plan.sizeUsd;
  const initialMargin = (sizeUsdAtMark * WAD) / rates.leverage;
  const fee = ceilDiv(sizeUsdAtMark * rates.takerPpm, PPM);
  const orderAmount = ceilDiv(initialMargin + fee, USDL_SCALE);
  const margin = collateralUnits(freeMargin);
  let execution = sizeUsdAtMark * (numerator - movement);
  if (market && !margin && plan.sizeUsdAtLimit !== undefined) {
    // A fixed limit can outlive its mark. Preserve the original tolerance
    // budget, but also cover the actual opening risk and adverse execution.
    const limit = plan.sizeUsdAtLimit;
    const risk = limit > sizeUsdAtMark ? limit : sizeUsdAtMark;
    const loss = market.isLong ? limit - sizeUsdAtMark : sizeUsdAtMark - limit;
    const atLimit =
      BPS *
      (risk * (WAD * PPM + rates.leverage * rates.takerPpm) +
        (loss > 0n ? loss : 0n) * rates.leverage * PPM);
    if (atLimit > execution) execution = atLimit;
  }
  const requiredAmount = market
    ? ceilDiv(execution + sizeUsdAtMark * movement, denominator) + fixed
    : orderAmount;
  const executionMinimum = market
    ? ceilDiv(execution, denominator) + fixed
    : orderAmount;
  const wallet = collateralUnits(walletBalance);
  const source =
    margin >= requiredAmount
      ? "margin"
      : margin + wallet < requiredAmount
        ? "insufficient"
        : (market ? margin === 0n : wallet >= requiredAmount)
          ? "wallet"
          : "split";
  const missing = requiredAmount > margin ? requiredAmount - margin : 0n;
  return {
    source,
    requiredAmount,
    orderAmount,
    executionMinimum,
    margin,
    wallet,
    reserveAmount: requiredAmount - orderAmount,
    shortfall: missing > wallet ? missing - wallet : 0n,
    depositAmount:
      source === "split" || (market && source === "wallet") ? missing : 0n,
  };
}

export function nativeOrderCapacity(
  freeMargin: number | null,
  walletBalance: string | undefined,
  leverage: number,
  takerBps: number,
  price: number,
  market?: MarketFunding & { lotSize?: bigint },
) {
  const { numerator, denominator, fixed } = fundingRatio(
    leverage,
    takerBps,
    market,
  );
  const available =
    collateralUnits(freeMargin) + collateralUnits(walletBalance);
  const freeCollateral = new Decimal(available.toString())
    .div(1_000_000)
    .toNumber();
  if (!Number.isFinite(price) || price <= 0 || available <= fixed)
    return { freeCollateral, maxQty: 0 };
  const notional = ((available - fixed) * denominator) / numerator;
  const priceWei = parseUnits(new Decimal(price).toFixed(18), 18);
  if (!priceWei) return { freeCollateral, maxQty: 0 };
  const lot = market?.lotSize || 10n ** 10n;
  const quantity = ((notional * WAD) / priceWei / lot) * lot;
  return {
    freeCollateral,
    maxQty: new Decimal(quantity.toString()).div(WAD.toString()).toNumber(),
  };
}
