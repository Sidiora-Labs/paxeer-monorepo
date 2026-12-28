import {
  isLimitReduction,
  useMarketPause,
} from "@paxeer-network/paxeer-backend/marketPause";
import {
  classifyError,
  makeError,
} from "@paxeer-network/paxeer-backend/core/errors/classify";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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

type NativeQuote = Awaited<ReturnType<typeof prepareNativeQuote>>;

export async function waitForNativeQuoteUntil(options: {
  requestedKey: string;
  getCurrent: () => { key: string; timestamp: number } | null;
  getRequest: () => Promise<unknown> | null;
  isActive: () => boolean;
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + (options.timeoutMs ?? 3000);
  while (options.isActive()) {
    const latest = options.getCurrent();
    if (
      latest?.key === options.requestedKey &&
      now() - latest.timestamp <= NATIVE_QUOTE_MAX_AGE_MS
    )
      return true;
    const request = options.getRequest();
    if (!request) return false;
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    const completed = await Promise.race([
      request.then(
        () => true,
        () => true,
      ),
      sleep(Math.min(remaining, 50)).then(() => false),
    ]);
    if (completed) {
      const answer = options.getCurrent();
      return (
        answer?.key === options.requestedKey &&
        now() - answer.timestamp <= NATIVE_QUOTE_MAX_AGE_MS
      );
    }
  }
  return false;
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
  const pause = useMarketPause(order.symbol ?? "");
  const leverage = nativeFormLeverage(state, order.symbol, selectedLeverage);
  const [quote, setQuote] = useState<Awaited<
    ReturnType<typeof prepareNativeQuote>
  > | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [quoteError, setQuoteError] = useState<unknown | null>(null);
  const [tick, setTick] = useState(0);
  const quoteRef = useRef<NativeQuote | null>(null);
  const lastRequestedMarkRef = useRef<number | null>(null);
  const quoteRequestsRef = useRef(
    new Map<
      string,
      {
        promise: Promise<NativeQuote | null>;
        cancel: () => void;
        started: boolean;
        failed: boolean;
      }
    >(),
  );
  const mountedRef = useRef(true);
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
  quoteRef.current = quote;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const request of quoteRequestsRef.current.values()) {
        if (!request.started) request.cancel();
      }
    };
  }, []);
  useEffect(() => {
    for (const [requestKey, request] of quoteRequestsRef.current) {
      if (requestKey !== key && !request.started) request.cancel();
    }
  }, [key]);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  const ensureNativeQuoteRequest = (requestedKey: string) => {
    const existing = quoteRequestsRef.current.get(requestedKey);
    if (existing) return existing.promise;
    if (requestedKey !== key || !Number.isFinite(markPrice)) return null;
    lastRequestedMarkRef.current = markPrice;
    let request!: Promise<NativeQuote | null>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveRequest!: (value: NativeQuote | null) => void;
    const requestState = {
      promise: null as unknown as Promise<NativeQuote | null>,
      cancel: () => {},
      started: false,
      failed: false,
    };
    request = new Promise<NativeQuote | null>((resolve) => {
      resolveRequest = resolve;
      timer = setTimeout(() => {
        requestState.started = true;
        void prepareNativeQuote(order, markPrice, leverage)
          .then((value) => {
            // A price tick does not throw away an answer for the same order.
            if (value.key === requestedKey && value.key === activeKey.current) {
              quoteRef.current = value;
            }
            if (quoteRequestsRef.current.get(requestedKey)?.promise === request)
              quoteRequestsRef.current.delete(requestedKey);
            if (mountedRef.current && value.key === activeKey.current)
              setQuote(value);
            resolve(value);
          })
          .catch((reason) => {
            requestState.failed = true;
            if (quoteRequestsRef.current.get(requestedKey)?.promise === request)
              quoteRequestsRef.current.delete(requestedKey);
            const failure = classifyError(reason, "native-order/quote");
            if (mountedRef.current && activeKey.current === requestedKey) {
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
            resolve(null);
          })
          .finally(() => {
            if (quoteRequestsRef.current.get(requestedKey)?.promise === request)
              quoteRequestsRef.current.delete(requestedKey);
          });
      }, 120);
    });
    requestState.promise = request;
    requestState.cancel = () => {
      if (timer) clearTimeout(timer);
      quoteRequestsRef.current.delete(requestedKey);
      resolveRequest(null);
    };
    quoteRequestsRef.current.set(requestedKey, requestState);
    return request;
  };
  useEffect(() => {
    setQuoteError(null);
    if (
      pause ||
      !state.address ||
      !Number(order.order_quantity) ||
      !Number.isFinite(markPrice) ||
      order.reduce_only
    )
      return;
    if (
      tick === 0 &&
      lastRequestedMarkRef.current === markPrice &&
      quoteRef.current?.key === key &&
      Date.now() - quoteRef.current.timestamp <= NATIVE_QUOTE_MAX_AGE_MS
    )
      return;
    ensureNativeQuoteRequest(key);
    return undefined;
  }, [key, markPrice, tick, pause]);
  const current =
    quote?.key === key &&
    Date.now() - quote.timestamp <= NATIVE_QUOTE_MAX_AGE_MS
      ? quote
      : null;
  const validate = async (orderOverride?: Partial<typeof order>) => {
    const candidate = orderOverride ? { ...order, ...orderOverride } : order;
    // A position limit uses close sizing, with no entry quote or collateral.
    if (
      isLimitReduction(
        candidate.order_type ?? candidate.type,
        candidate.reduce_only,
      )
    ) {
      if (!(Number(candidate.order_price) > 0))
        throw traderFacingError("Enter a positive order price.");
      if (!(Number(candidate.order_quantity) > 0))
        throw traderFacingError("Enter a positive close quantity.");
      return candidate;
    }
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
      if (
        funding.source === "insufficient" &&
        !closesOpposite &&
        !candidate.native_agreement
      )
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
      if (
        isMarketEntry &&
        (!quoteForSubmission ||
          Date.now() - quoteForSubmission.timestamp > NATIVE_QUOTE_MAX_AGE_MS)
      ) {
        quoteForSubmission = null;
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
            current: null,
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
  const capacity = (isLong: boolean) =>
    nativeOrderCapacity(
      state.freeCollateral,
      state.walletBalances.USDC,
      leverage,
      state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
      referencePrice,
      (order.order_type ?? order.type ?? "MARKET").toUpperCase() === "MARKET" &&
        !order.reduce_only
        ? {
            isLong,
            slippageBps: openToleranceBps(order.slippage),
            lotSize: nativeLotSize(order.symbol),
          }
        : undefined,
    );
  const { freeCollateral, maxQty: maxBuy } = capacity(true);
  const maxSell = capacity(false).maxQty;
  const maxQty = order.side === "SELL" ? maxSell : maxBuy;
  const estLiqPrice = current
    ? Number(formatUnits(current.quote.liquidationPrice, 18))
    : null;
  const estSlippage = current
    ? Number(formatUnits(current.quote.priceImpact, 18))
    : null;
  const makeNativeQuoteReview = (value: NativeQuote | null) =>
    value?.key === key && (value?.estimated || value?.terms)
      ? {
          terms: value.terms,
          boundPrice: Number(formatUnits(value.quote.entryPrice, 18)),
          shownBound: {
            key: value.key,
            price: value.quote.entryPrice.toString(),
          },
          toleranceBps: openToleranceBps(order.slippage),
          estimated: Boolean(value.estimated),
          closeOnly: Boolean(value.closeOnly),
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
  const nativeQuoteReview = makeNativeQuoteReview(current);
  const waitForNativeQuote = async (requestedKey: string, timeoutMs = 3000) => {
    return waitForNativeQuoteUntil({
      requestedKey,
      getCurrent: () => quoteRef.current,
      getRequest: () => ensureNativeQuoteRequest(requestedKey),
      isActive: () => mountedRef.current && activeKey.current === requestedKey,
      timeoutMs,
    });
  };
  const isNativeQuotePending = useCallback((requestedKey: string) => {
    const freshQuote =
      quoteRef.current?.key === requestedKey &&
      Date.now() - quoteRef.current.timestamp <= NATIVE_QUOTE_MAX_AGE_MS;
    return !freshQuote && quoteRequestsRef.current.has(requestedKey);
  }, []);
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
    funding:
      current?.terms?.funding ??
      (() => {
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
    maxQtys: { maxBuy, maxSell },
    estLiqPrice,
    estLiqPriceDistance:
      estLiqPrice && markPrice
        ? Math.abs(estLiqPrice - markPrice) / markPrice
        : null,
    estSlippage,
    estLeverage: leverage,
    symbolLeverage: leverage,
    nativeQuoteReview,
    nativeQuoteKey: current?.key ?? key,
    nativeQuoteReady: Boolean(current),
    getNativeQuoteReview: () => {
      const value = quoteRef.current;
      if (!value || Date.now() - value.timestamp > NATIVE_QUOTE_MAX_AGE_MS)
        return null;
      return makeNativeQuoteReview(value);
    },
    waitForNativeQuote,
    isNativeQuotePending,
  };
}
