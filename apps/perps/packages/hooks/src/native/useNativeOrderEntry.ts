import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { Decimal } from "@paxeer-network/utils";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import {
  prepareNativeQuote,
  executeNativeOrder,
  nativeOrderKey,
  NATIVE_QUOTE_MAX_AGE_MS,
  planNativeOrder,
} from "@paxeer-network/paxeer-backend/nativeTrading";
import { formatUnits } from "viem";
import {
  nativeOrderCapacity,
  nativeOrderFunding,
  NativeInsufficientBalanceError,
} from "@paxeer-network/paxeer-backend/nativeOrderPlan";
import { highestPerpsFeeTier } from "@paxeer-network/paxeer-backend/core/perps/feeTier";
import {
  nativeFormLeverage,
  toNativeSymbol,
} from "@paxeer-network/paxeer-backend/nativeMetadata";
export function useNativeOrderEntry(
  order: any,
  selectedLeverage: number | undefined,
  reset: () => void,
  beforeDeposit?: () => Promise<void>,
) {
  const state = useSyncExternalStore(
    subscribeNativeSnapshot,
    getNativeSnapshot,
    getNativeSnapshot,
  );
  const leverage = nativeFormLeverage(state, order.symbol, selectedLeverage);
  const [quote, setQuote] = useState<Awaited<
    ReturnType<typeof prepareNativeQuote>
  > | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const markPrice =
    state.markets.find(
      (row) => row.symbol === toNativeSymbol(order.symbol ?? ""),
    )?.mark_price ?? Number.NaN;
  let key = "";
  try {
    key = nativeOrderKey(order, leverage);
  } catch {}
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let cancelled = false;
    setQuote(null);
    setError(null);
    if (
      !state.address ||
      !Number(order.order_quantity) ||
      !Number.isFinite(markPrice) ||
      order.reduce_only
    )
      return;
    const timer = setTimeout(() => {
      void prepareNativeQuote(order, markPrice, leverage)
        .then((value) => {
          if (!cancelled) setQuote(value);
        })
        .catch((reason) => {
          if (!cancelled) {
            setError(errorMessageForDisplay(reason));
          }
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, markPrice, tick]);
  const current =
    quote?.key === key &&
    Date.now() - quote.timestamp <= NATIVE_QUOTE_MAX_AGE_MS
      ? quote
      : null;
  const validate = async (orderOverride?: Partial<typeof order>) => {
    const candidate = orderOverride ? { ...order, ...orderOverride } : order;
    const plan = planNativeOrder(candidate, markPrice, leverage);
    if (!candidate.reduce_only) {
      const current = getNativeSnapshot();
      const funding = nativeOrderFunding(
        plan,
        current.freeCollateral,
        current.walletBalances.USDC,
        leverage,
        current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
      );
      const quantity = new Decimal(order.order_quantity ?? order.quantity ?? 0);
      const { maxQty } = nativeOrderCapacity(
        current.freeCollateral,
        current.walletBalances.USDC,
        leverage,
        current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
        plan.type === "MARKET" ? markPrice : Number(order.order_price),
      );
      if (quantity.gt(maxQty)) {
        const error = new Error(
          `Order quantity exceeds the maximum available quantity of ${maxQty}.`,
        );
        Object.assign(error, { code: "MAX_QUANTITY", maxQty });
        throw error;
      }
      if (funding.source === "insufficient")
        throw new NativeInsufficientBalanceError();
    }
    return order;
  };
  const pending = useRef<ReturnType<typeof executeNativeOrder> | null>(null);
  const place = async (options?: {
    resetOnSuccess?: boolean;
    order?: Partial<typeof order>;
  }) => {
    setIsMutating(true);
    try {
      const candidate = options?.order ? { ...order, ...options.order } : order;
      await validate(options?.order);
      if (
        error &&
        !candidate.reduce_only &&
        (candidate.order_type ?? "MARKET") === "MARKET"
      )
        throw new Error(error);
      if (
        !candidate.reduce_only &&
        (candidate.order_type ?? "MARKET") === "MARKET" &&
        !current
      )
        throw new Error("Wait for a fresh Paxeer quote before submitting.");
      if (candidate.tp_trigger_price || candidate.sl_trigger_price)
        throw new Error(
          "Attach TP/SL to the confirmed native position after opening it.",
        );
      const result = await executeNativeOrder(
        {
          ...candidate,
          leverage,
          native_quote_id: current?.id,
        },
        { beforeDeposit },
      );
      if (options?.resetOnSuccess !== false) reset();
      return result;
    } finally {
      pending.current = null;
      setIsMutating(false);
    }
  };
  const submit = (options?: {
    resetOnSuccess?: boolean;
    order?: Partial<typeof order>;
  }) => (pending.current ??= place(options));
  const referencePrice =
    (order.order_type ?? order.type ?? "MARKET").toUpperCase() === "MARKET"
      ? markPrice
      : Number(order.order_price) || markPrice;
  const { freeCollateral, maxQty } = nativeOrderCapacity(
    state.freeCollateral,
    state.walletBalances.USDC,
    leverage,
    state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
    referencePrice,
  );
  const estLiqPrice = current
    ? Number(formatUnits(current.quote.liquidationPrice, 18))
    : null;
  const estSlippage = current
    ? Number(formatUnits(current.quote.priceImpact, 18))
    : null;
  return {
    submit,
    helper: {
      validate,
      validator: validate,
      getProjectedUSDCBorrow: () => null,
    },
    isMutating,
    freeCollateral,
    accountAvailable: state.freeCollateral ?? 0,
    walletAvailable: Number(state.walletBalances.USDC ?? 0),
    funding: (() => {
      try {
        const plan = planNativeOrder(order, markPrice, leverage);
        return nativeOrderFunding(
          plan,
          state.freeCollateral,
          state.walletBalances.USDC,
          leverage,
          state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
        );
      } catch {
        return undefined;
      }
    })(),
    maxQty,
    maxQtys: { maxBuy: maxQty, maxSell: maxQty },
    estLiqPrice,
    estLiqPriceDistance:
      estLiqPrice && markPrice
        ? Math.abs(estLiqPrice - markPrice) / markPrice
        : null,
    estSlippage,
    estLeverage: leverage,
    symbolLeverage: leverage,
  };
}
