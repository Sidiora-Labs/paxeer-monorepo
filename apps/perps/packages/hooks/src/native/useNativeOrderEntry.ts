import {
  classifyError,
  makeError,
} from "@paxeer-network/paxeer-backend/core/errors/classify";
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
  tightenNativeQuote,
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
  nativeLotSize,
  toNativeSymbol,
} from "@paxeer-network/paxeer-backend/nativeMetadata";
import { traderFacingError } from "@paxeer-network/paxeer-backend/core/perps/traderFacingError";
import { openToleranceBps } from "@paxeer-network/paxeer-backend/core/perps/openTolerance";

export async function getNativeQuoteForSubmission<T>(options: {
  current: T | null;
  refresh: () => Promise<T>;
}): Promise<T> {
  return options.current ?? options.refresh();
}
export function useNativeOrderEntry(
  order: any,
  selectedLeverage: number | undefined,
  reset: () => void,
  beforeDeposit?: () => Promise<void | boolean>,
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
  const [quoteError, setQuoteError] = useState<unknown | null>(null);
  const [tick, setTick] = useState(0);
  const markPrice =
    state.markets.find(
      (row) => row.symbol === toNativeSymbol(order.symbol ?? ""),
    )?.mark_price ?? Number.NaN;
  let key = "";
  try {
    key = nativeOrderKey(order, leverage);
  } catch {}
  const activeKey = useRef(key);
  activeKey.current = key;
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let cancelled = false;
    setQuoteError(null);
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
          // A price tick does not throw away an answer for the same order.
          if (value.key === activeKey.current) setQuote(value);
        })
        .catch((reason) => {
          if (!cancelled) {
            const failure = classifyError(reason, "native-order/quote");
            setQuoteError(
              failure.code === "UNKNOWN"
                ? makeError(
                    "TRADE_QUOTE_UNAVAILABLE",
                    "native-order/quote",
                    reason,
                  )
                : failure,
            );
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
    const plan = planNativeOrder(
      candidate,
      markPrice,
      leverage,
      nativeLotSize(candidate.symbol),
    );
    if (!candidate.reduce_only) {
      const current = getNativeSnapshot();
      const funding = nativeOrderFunding(
        plan,
        current.freeCollateral,
        current.walletBalances.USDC,
        leverage,
        current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
      );
      const closesOpposite =
        plan.type === "MARKET" &&
        state.positions.some((position) => {
          if (
            Number(position.marketId) !== Number(plan.marketId) ||
            Boolean(position.isLong) === plan.isLong
          )
            return false;
          const sizeBase =
            position.sizeBase != null
              ? BigInt(position.sizeBase)
              : BigInt(position.entryPrice ?? 0) > 0n
                ? (BigInt(position.sizeUsd ?? 0) * 10n ** 18n) /
                  BigInt(position.entryPrice)
                : 0n;
          return sizeBase >= plan.quantityBase;
        });
      if (funding.source === "insufficient" && !closesOpposite)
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
      const isMarketEntry =
        !candidate.reduce_only &&
        (candidate.order_type ?? "MARKET") === "MARKET";
      // The quote must belong to exactly the order that is sent.
      let quoteForSubmission =
        isMarketEntry && current?.key === nativeOrderKey(candidate, leverage)
          ? current
          : null;
      if (isMarketEntry && !quoteForSubmission) {
        // A confirm dialog can stay open longer than the quote TTL. Refresh at
        // confirmation time instead of rejecting a valid market submission.
        const latestMark = getNativeSnapshot().markets.find(
          (row) => row.symbol === toNativeSymbol(candidate.symbol ?? ""),
        )?.mark_price;
        if (!Number.isFinite(latestMark)) {
          throw (
            quoteError ??
            makeError("TRADE_QUOTE_UNAVAILABLE", "native-order/quote")
          );
        }
        try {
          quoteForSubmission = await getNativeQuoteForSubmission({
            current: quoteForSubmission,
            refresh: () =>
              prepareNativeQuote(candidate, latestMark as number, leverage),
          });
        } catch (reason) {
          const failure = classifyError(reason, "native-order/quote");
          throw Object.assign(
            new Error(failure.message, { cause: reason }),
            failure,
          );
        }
      }
      // Never send a wider limit than the one the confirm window showed for
      // this order. A limit shown for another order does not count.
      const shown = candidate.native_shown_bound;
      if (
        quoteForSubmission?.estimated &&
        shown?.key === quoteForSubmission.key
      )
        tightenNativeQuote(
          quoteForSubmission.id,
          candidate.side ?? "",
          BigInt(shown.price),
          quoteForSubmission.quote.entryPrice,
        );
      if (candidate.tp_trigger_price || candidate.sl_trigger_price)
        throw traderFacingError(
          "Set take profit or stop loss after the position is open.",
        );
      const result = await executeNativeOrder(
        {
          ...candidate,
          leverage,
          native_quote_id: quoteForSubmission?.id,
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
  const nativeQuoteReview = current?.estimated
    ? {
        boundPrice: Number(formatUnits(current.quote.entryPrice, 18)),
        shownBound: {
          key: current.key,
          price: current.quote.entryPrice.toString(),
        },
        toleranceBps: openToleranceBps(order.slippage),
        estimated: true,
        closeOnly: Boolean(current.closeOnly),
        walletFunding: (() => {
          try {
            const plan = planNativeOrder(order, markPrice, leverage);
            return (
              nativeOrderFunding(
                plan,
                state.freeCollateral,
                state.walletBalances.USDC,
                leverage,
                state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
              ).source === "wallet"
            );
          } catch {
            return false;
          }
        })(),
      }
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
    nativeQuoteReview,
  };
}
