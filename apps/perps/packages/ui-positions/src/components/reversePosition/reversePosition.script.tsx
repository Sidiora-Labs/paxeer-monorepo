import { useCallback, useMemo, useRef, useState } from "react";
import {
  getStoredSlippage,
  applyOpeningSlippage,
  useLocalStorage,
  useMarkPrice,
  usePositionStream,
  useSubAccountMutation,
  useSymbolsInfo,
} from "@paxeer-network/hooks";
import { useDataTap } from "@paxeer-network/react-app";
import { API, MarginMode, OrderSide, OrderType } from "@paxeer-network/types";
import { useScreen } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { useTranslation } from "@paxeer-network/i18n";
import { toast } from "@paxeer-network/ui";
import {
  classifyError,
  errorMessageForDisplay,
  precompileErrorName,
} from "@paxeer-network/paxeer-backend/core/errors/classify";
import { isPageActive } from "@paxeer-network/paxeer-backend/core/net/realtime";
import {
  nativeOrderFunding,
  planNativeOrder,
  prepareNativeQuote,
  refreshNativeMarkPrice,
} from "@paxeer-network/paxeer-backend/nativeTrading";
import { getNativeSnapshot } from "@paxeer-network/paxeer-backend/runtime";
import { nativeLotSize } from "@paxeer-network/paxeer-backend/nativeMetadata";
import {
  readClosedStateAt,
  readFreeCollateralAt,
  readPositionsAt,
} from "@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats";

export interface UseReversePositionScriptOptions {
  position: API.PositionExt | API.PositionTPSLExt;
  onSuccess?: () => void;
  onError?: (error: any) => void;
  calcMode?: "markPrice" | "lastPrice";
}

// Validation error types
export type ReversePositionValidationError = "belowMin" | null;

// Maximum number of orders per batch request
const MAX_BATCH_ORDER_SIZE = 20;
const CLOSE_STATE_TIMEOUT_MS = 10_000;
const HIDDEN_PAGE_TIMEOUT_MS = 60_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function marketQuantity(value: number, decimals: number) {
  return new Decimal(Number.isFinite(value) ? value : 0)
    .todp(decimals)
    .toString();
}

type ClosedPositionWaitResult =
  | { status: "closed"; freeCollateral: number; markPrice?: number }
  | { status: "still-open"; remaining: number }
  | { status: "inactive" }
  | { status: "timeout" };

async function waitForClosedPosition(
  positionId: string | number,
  blockNumber: bigint,
  marketId?: bigint,
): Promise<ClosedPositionWaitResult> {
  // The receipt block is enough to select one current endpoint. Read the
  // account, position and opening mark together so no answer is polled twice.
  if (typeof readClosedStateAt === "function") {
    const state = await readClosedStateAt(blockNumber, marketId);
    if (!state) return { status: "timeout" };
    const row = state.positions.find(
      (candidate: any) => String(candidate.positionId) === String(positionId),
    );
    if (row)
      return {
        status: "still-open",
        remaining: Number(row.sizeBase ?? Number.NaN) / 1e18,
      };
    if (Number.isFinite(state.freeCollateral))
      return {
        status: "closed",
        freeCollateral: state.freeCollateral,
        markPrice: state.markPrice,
      };
    return { status: "timeout" };
  }
  let deadline = Date.now() + CLOSE_STATE_TIMEOUT_MS;
  const hiddenDeadline = Date.now() + HIDDEN_PAGE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    // A wallet app in front hides the page: its time does not count.
    if (!isPageActive()) {
      if (Date.now() >= hiddenDeadline) return { status: "inactive" };
      await sleep(250);
      deadline = Date.now() + CLOSE_STATE_TIMEOUT_MS;
      continue;
    }
    const [freeCollateral, read] = await Promise.all([
      readFreeCollateralAt(blockNumber),
      readPositionsAt(blockNumber),
    ]);
    if (read && !read.stale) {
      const row = read.positions.find(
        (candidate: any) => String(candidate.positionId) === String(positionId),
      );
      if (row)
        return {
          status: "still-open",
          remaining: Number(row.sizeBase ?? Number.NaN) / 1e18,
        };
      if (freeCollateral !== false && Number.isFinite(freeCollateral))
        return { status: "closed", freeCollateral };
    }
    await sleep(250);
  }
  return { status: "timeout" };
}

function definitelyNotSent(error: unknown) {
  const classified = classifyError(error);
  let current: any = error;
  for (let depth = 0; current && depth < 8; depth++) {
    if (
      current.name === "TransactionRevertedError" ||
      current.submissionPhase === "preflight"
    )
      return true;
    current = current.cause;
  }
  return (
    classified.code === "WALLET_USER_REJECTED" ||
    classified.code.startsWith("VALIDATION_") ||
    classified.code.startsWith("TRADE_") ||
    classified.code === "RPC_SUBMISSION_TIMEOUT"
  );
}

function hasSlippageRefusal(error: unknown) {
  let current: any = error;
  for (let depth = 0; current && depth < 10; depth++) {
    if (precompileErrorName(current) === "PerpsSlippageExceeded") return true;
    current = current.cause;
  }
  return false;
}

function movedBeyondRetryBound(
  initial: number,
  fresh: number,
  slippage: number,
) {
  if (!Number.isFinite(initial) || !Number.isFinite(fresh)) return true;
  return Math.abs(fresh - initial) / initial > (2 * slippage) / 100;
}

/**
 * Hook for managing reverse position enabled state
 * Separates desktop and mobile preferences internally
 */
export const useReversePositionEnabled = () => {
  const { isMobile, isDesktop } = useScreen();

  // Preference storage for desktop and mobile separately
  const [desktopEnabled, setDesktopEnabled] = useLocalStorage(
    "paxeerNetwork_reverse_position_enabled_desktop",
    true,
  );
  const [mobileEnabled, setMobileEnabled] = useLocalStorage(
    "paxeerNetwork_reverse_position_enabled_mobile",
    true,
  );

  // Get current preference based on platform
  const isEnabled = useMemo(() => {
    if (isMobile) {
      return mobileEnabled;
    }
    if (isDesktop) {
      return desktopEnabled;
    }
    return false;
  }, [isMobile, isDesktop, desktopEnabled, mobileEnabled]);

  // Set enabled state based on current platform
  const setEnabled = useCallback(
    (enabled: boolean) => {
      if (isMobile) {
        setMobileEnabled(enabled);
      } else if (isDesktop) {
        setDesktopEnabled(enabled);
      }
    },
    [isMobile, isDesktop, setMobileEnabled, setDesktopEnabled],
  );

  return {
    isEnabled,
    setEnabled,
  };
};

export const useReversePositionScript = (
  options?: UseReversePositionScriptOptions,
) => {
  const { position, onSuccess, onError } = options || {};
  const { t } = useTranslation();
  const { isEnabled, setEnabled } = useReversePositionEnabled();

  // Get pnlNotionalDecimalPrecision from localStorage
  const [pnlNotionalDecimalPrecision] = useLocalStorage(
    "pnlNotionalDecimalPrecision",
    2,
  );

  const symbolsInfo = useSymbolsInfo();
  const symbol = position?.symbol || "";
  const { data: symbolMarketPrice } = useMarkPrice(symbol);
  const symbolInfo = symbolsInfo?.[symbol];

  // Get position stream data for unrealized PnL
  const calcMode = options?.calcMode || "markPrice";
  const [positionData] = usePositionStream(symbol, {
    calcMode,
    includedPendingOrder: false,
  });
  const rawPositionRows = useDataTap(positionData?.rows, { fallbackData: [] });

  // Find the current position and extract unrealized_pnl
  const unrealizedPnL = useMemo(() => {
    if (!rawPositionRows || !symbol) return position?.unrealized_pnl;
    const currentPosition = rawPositionRows.find(
      (p) => p.symbol === symbol && p.position_qty !== 0,
    );
    return currentPosition?.unrealized_pnl ?? position?.unrealized_pnl;
  }, [rawPositionRows, symbol]);

  // Get base_min and base_max from symbol info
  const baseMin = useMemo(() => {
    if (!symbolInfo) return 0;
    return symbolInfo("base_min") || 0;
  }, [symbolInfo]);

  const baseMax = useMemo(() => {
    if (!symbolInfo) return 0;
    return symbolInfo("base_max") || 0;
  }, [symbolInfo]);

  const baseDp = useMemo(() => {
    if (!symbolInfo) return 6;
    return symbolInfo("base_dp") || 6;
  }, [symbolInfo]);

  // Calculate reverse order quantity
  const positionQty = useMemo(() => {
    if (!position) return 0;
    return Math.abs(position.position_qty);
  }, [position]);

  // Determine current position side
  const isLong = useMemo(() => {
    if (!position) return false;
    return position.position_qty > 0;
  }, [position]);

  const reverseQty = positionQty;

  // Validation: check if reverse quantity is below minimum (highest priority)
  const validationError = useMemo<ReversePositionValidationError>(() => {
    if (!position || !symbolInfo) return null;
    if (baseMin > 0 && reverseQty < baseMin) {
      return "belowMin";
    }
    return null;
  }, [position, symbolInfo, reverseQty, baseMin]);

  // Calculate split orders if quantity exceeds base_max
  const splitOrders = useMemo(() => {
    if (!position || !symbolInfo || baseMax <= 0 || reverseQty <= 0) {
      return { needsSplit: false, orders: [] };
    }

    const buildOrder = (qty: number, side: OrderSide, reduceOnly: boolean) => {
      return {
        symbol: position.symbol,
        order_type: OrderType.MARKET,
        side,
        order_quantity: new Decimal(qty).todp(baseDp).toString(),
        reduce_only: reduceOnly,
        // Use position's margin_mode or default to CROSS for backward compatibility
        margin_mode: position.margin_mode || MarginMode.CROSS,
      };
    };

    const closeSide = isLong ? OrderSide.SELL : OrderSide.BUY;
    const openSide = isLong ? OrderSide.SELL : OrderSide.BUY;

    // If reverse quantity doesn't exceed base_max, no split needed
    if (reverseQty <= baseMax) {
      return {
        needsSplit: false,
        orders: [
          buildOrder(reverseQty, closeSide, true),
          buildOrder(reverseQty, openSide, false),
        ],
      };
    }

    // Calculate split orders
    const orders: {
      symbol: string;
      order_type: OrderType;
      side: OrderSide;
      order_quantity: string;
      reduce_only: boolean;
      margin_mode: MarginMode;
    }[] = [];
    const perOrderQty = baseMax;
    const numOrders = Math.ceil(reverseQty / baseMax);

    for (let i = 0; i < numOrders - 1; i++) {
      orders.push(buildOrder(perOrderQty, closeSide, true));
    }
    orders.push(
      buildOrder(reverseQty - perOrderQty * (numOrders - 1), closeSide, true),
    );
    for (let i = 0; i < numOrders - 1; i++) {
      orders.push(buildOrder(perOrderQty, openSide, false));
    }

    // Last order gets the remaining quantity
    orders.push(
      buildOrder(reverseQty - perOrderQty * (numOrders - 1), openSide, false),
    );

    return {
      needsSplit: true,
      orders,
    };
  }, [position, symbolInfo, reverseQty, baseMax, baseDp]);

  // Local state to track the entire reverse position process
  // This is needed because when orders are split into multiple batches,
  // the mutation's isMutating only reflects the current batch
  const [isReversing, setIsReversing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const reversingRef = useRef(false);

  // Batch order mutation - always use batch API
  const [doBatchCreateOrder] = useSubAccountMutation(
    "/v1/batch-order",
    "POST",
    {
      accountId: position?.account_id,
    },
  );

  // Reverse position logic
  const reversePosition = useCallback(async () => {
    if (!position || positionQty === 0) {
      // toast.error("No position to reverse");
      return false;
    }

    // Don't allow if validation error exists
    if (validationError) {
      return false;
    }

    if (reversingRef.current) return false;

    reversingRef.current = true;
    setIsReversing(true);
    const market = symbolInfo?.("base") ?? position.symbol;
    const statusQuantity = marketQuantity(reverseQty, baseDp);
    const currentSide = isLong
      ? t("positions.positionSide.long")
      : t("positions.positionSide.short");
    const oppositeSide = isLong
      ? t("positions.positionSide.short")
      : t("positions.positionSide.long");
    setStatusMessage(
      t("positions.reverse.closing", {
        side: currentSide,
        quantity: statusQuantity,
        market,
      }),
    );
    let closeComplete = false;
    let closeAttempted = false;
    let confirmedMarkPrice = Number.NaN;
    let openingRetryUsed = false;
    try {
      const slippage = getStoredSlippage();
      const ordersArray = applyOpeningSlippage(splitOrders.orders, slippage);
      const closeOrders = ordersArray.filter((order) => order.reduce_only);
      const openOrders = ordersArray
        .filter((order) => !order.reduce_only)
        .map((order) => ({
          ...order,
          leverage: position.leverage || 1,
        }));
      const nativePositionId =
        (position as API.PositionExt & { position_id?: string | number })
          .position_id ??
        (position as API.PositionExt & { positionId?: string | number })
          .positionId;
      if (nativePositionId == null || !getNativeSnapshot().address) {
        if (ordersArray.length <= MAX_BATCH_ORDER_SIZE) {
          const result = await doBatchCreateOrder({
            orders: ordersArray,
            symbol: position.symbol,
          });
          if (!result || result.error)
            throw result?.error || new Error("Batch order failed");
        } else {
          for (let i = 0; i < ordersArray.length; i += MAX_BATCH_ORDER_SIZE) {
            const batch = ordersArray.slice(i, i + MAX_BATCH_ORDER_SIZE);
            const result = await doBatchCreateOrder({
              orders: batch,
              symbol: position.symbol,
            });
            await new Promise((resolve) =>
              setTimeout(resolve, batch.length * 110),
            );
            if (!result || result.error)
              throw result?.error || new Error("Batch order failed");
          }
        }
        onSuccess?.();
        return true;
      }
      const mark =
        getNativeSnapshot().markets.find(
          (row: any) =>
            row.symbol === symbol.replace(/^PERP_/, "").replace(/_USDC$/, ""),
        )?.mark_price ?? symbolMarketPrice;
      const current = getNativeSnapshot();
      confirmedMarkPrice = Number(mark);
      if (current.freeCollateral === null || !Number.isFinite(mark)) {
        const error = new Error(t("positions.reverse.accountUnavailable"));
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      try {
        const leverage = position.leverage || 1;
        const feeBps = current.feeTier?.takerBps ?? 4.5;
        const plans = openOrders.map((order) =>
          planNativeOrder(
            order,
            Number(mark),
            leverage,
            nativeLotSize(order.symbol),
          ),
        );
        const required = plans.reduce(
          (total, plan) =>
            total +
            Number(
              nativeOrderFunding(plan, 0, "0", leverage, feeBps).requiredAmount,
            ) /
              1_000_000,
          0,
        );
        const rawPosition = position as API.PositionExt & {
          margin?: number | string;
          collateral?: number | string;
        };
        const margin = Number(
          rawPosition.margin ?? rawPosition.collateral ?? 0,
        );
        const pnl = Number(position.unrealized_pnl ?? 0);
        const closingFee =
          Math.abs(reverseQty * Number(mark) * feeBps) / 10_000;
        if (current.freeCollateral + margin + pnl - closingFee < required)
          throw new Error(t("positions.reverse.insufficientFunds"));
      } catch (error) {
        const wrapped = new Error(
          t("positions.reverse.nothingChanged", {
            reason: errorMessageForDisplay(error),
          }),
        );
        toast.error(wrapped.message);
        onError?.(wrapped);
        return false;
      }
      let closeBlock: bigint | undefined;
      closeAttempted = true;
      const closeOrder = {
        ...closeOrders[0],
        order_quantity: new Decimal(reverseQty).todp(baseDp).toString(),
        native_position_id: nativePositionId,
        native_close_all: true,
      };
      const closeResult = await doBatchCreateOrder({
        orders: [closeOrder],
        symbol: position.symbol,
      });
      if (!closeResult || closeResult.error)
        throw closeResult?.error || new Error("Close order failed");
      const closeRow = closeResult.data?.rows?.[0] ?? closeResult.rows?.[0];
      const closeBlockValue =
        closeRow?.data?.block_number ??
        closeRow?.block_number ??
        closeResult.data?.block_number ??
        closeResult.block_number;
      if (typeof closeBlockValue === "bigint") closeBlock = closeBlockValue;
      else if (
        typeof closeBlockValue === "string" &&
        /^\d+$/.test(closeBlockValue)
      )
        closeBlock = BigInt(closeBlockValue);
      closeComplete = true;
      if (closeBlock === undefined) {
        const error = new Error(t("positions.reverse.closedStateTimeout"));
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      const closeData = closeRow?.data ?? closeRow ?? {};
      const closeFilledKnown = closeData.filled_quantity_known !== false;
      const closeFilled = Number(closeData.filled_quantity ?? 0);
      const closeWait = await waitForClosedPosition(
        nativePositionId,
        closeBlock,
        (() => {
          try {
            return BigInt(
              (
                planNativeOrder(
                  openOrders[0],
                  Number(mark),
                  position.leverage || 1,
                  nativeLotSize(openOrders[0].symbol),
                ) as any
              ).marketId,
            );
          } catch {
            return undefined;
          }
        })(),
      );
      if (closeWait.status === "inactive") {
        const error = new Error(t("positions.reverse.pageInactive"));
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      if (closeWait.status === "timeout") {
        const error = new Error(t("positions.reverse.closedStateTimeout"));
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      if (closeWait.status === "still-open") {
        const remaining = Number.isFinite(closeWait.remaining)
          ? closeWait.remaining
          : closeFilledKnown
            ? Math.max(reverseQty - closeFilled, 0)
            : undefined;
        const error = new Error(
          closeFilledKnown && remaining !== undefined
            ? t("positions.reverse.closeStillOpen", {
                closed: marketQuantity(closeFilled, baseDp),
                remaining: marketQuantity(remaining, baseDp),
                market: symbolInfo?.("base") ?? position.symbol,
              })
            : t("positions.reverse.closeStillOpenUnknown"),
        );
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      let freeCollateral = closeWait.freeCollateral;
      const closeMarkPrice = closeWait.markPrice;
      setStatusMessage(
        t("positions.reverse.opening", {
          side: oppositeSide,
          quantity: statusQuantity,
          market,
        }),
      );
      let opened = 0;
      let openedKnown = true;
      const stoppedText = (reason: string) =>
        !openedKnown
          ? t("positions.reverse.openingUnknown")
          : opened > 0
            ? t("positions.reverse.partialOpening", {
                quantity: marketQuantity(opened, baseDp),
                market,
                reason,
              })
            : t("positions.reverse.closedNothing", { reason });
      for (const order of openOrders) {
        const snapshot = getNativeSnapshot();
        const nativeSymbol = symbol.replace(/^PERP_/, "").replace(/_USDC$/, "");
        const markPrice =
          closeMarkPrice ??
          snapshot.markets.find((row: any) => row.symbol === nativeSymbol)
            ?.mark_price ??
          symbolMarketPrice;
        const leverage = position.leverage || 1;
        let quote: Awaited<ReturnType<typeof prepareNativeQuote>> | undefined;
        let oppositeSeen = false;
        let paidFrom: number;
        let nextFreeCollateral = freeCollateral;
        try {
          if (snapshot.address !== current.address)
            throw new Error(t("positions.reverse.walletChanged"));
          if (!Number.isFinite(markPrice))
            throw new Error(t("positions.reverse.quoteUnavailable"));
          const quoteDeadline = Date.now() + CLOSE_STATE_TIMEOUT_MS;
          while (Date.now() < quoteDeadline) {
            try {
              quote = await prepareNativeQuote(
                order,
                Number(markPrice),
                leverage,
              );
              if (quote.closeOnly) {
                oppositeSeen = true;
                await sleep(250);
                continue;
              }
              break;
            } catch (error) {
              if (precompileErrorName(error) !== "PerpsUnknownPosition")
                throw error;
              await sleep(250);
            }
          }
          if (!quote || quote.closeOnly)
            throw new Error(
              t(
                oppositeSeen
                  ? "positions.reverse.oppositePosition"
                  : "positions.reverse.quoteUnavailable",
              ),
            );
          const latest = getNativeSnapshot();
          const funding = nativeOrderFunding(
            quote.plan,
            freeCollateral,
            "0",
            leverage,
            latest.feeTier?.takerBps ?? 4.5,
          );
          if (funding.source !== "margin")
            throw new Error(t("positions.reverse.insufficientFunds"));
          paidFrom = freeCollateral;
          nextFreeCollateral =
            freeCollateral - Number(funding.requiredAmount) / 1_000_000;
        } catch (error) {
          const wrapped = new Error(stoppedText(errorMessageForDisplay(error)));
          toast.error(wrapped.message);
          onError?.(wrapped);
          return false;
        }
        try {
          let result: any;
          try {
            result = await doBatchCreateOrder({
              orders: [
                {
                  ...order,
                  native_quote_id: quote.id,
                  native_free_collateral: paidFrom,
                },
              ],
              symbol: position.symbol,
            });
            if (!result || result.error)
              throw result?.error || new Error("Opening order failed");
          } catch (error) {
            if (
              openingRetryUsed ||
              !hasSlippageRefusal(error) ||
              (!definitelyNotSent(error) &&
                !(error as any)?.name?.includes("TransactionReverted"))
            )
              throw error;
            openingRetryUsed = true;
            setStatusMessage(t("positions.reverse.priceMovedRetry"));
            const freshMark =
              typeof refreshNativeMarkPrice === "function"
                ? await refreshNativeMarkPrice(order, leverage)
                : Number(
                    getNativeSnapshot().markets.find(
                      (row: any) => row.symbol === nativeSymbol,
                    )?.mark_price,
                  );
            if (
              movedBeyondRetryBound(
                confirmedMarkPrice,
                freshMark,
                Number(order.slippage ?? getStoredSlippage()),
              )
            )
              throw error;
            const retryQuote = await prepareNativeQuote(
              order,
              freshMark,
              leverage,
            );
            if (retryQuote.closeOnly) throw error;
            const retryFunding = nativeOrderFunding(
              retryQuote.plan,
              freeCollateral,
              "0",
              leverage,
              getNativeSnapshot().feeTier?.takerBps ?? 4.5,
            );
            if (retryFunding.source !== "margin") throw error;
            paidFrom = freeCollateral;
            nextFreeCollateral =
              freeCollateral - Number(retryFunding.requiredAmount) / 1_000_000;
            result = await doBatchCreateOrder({
              orders: [
                {
                  ...order,
                  native_quote_id: retryQuote.id,
                  native_free_collateral: paidFrom,
                },
              ],
              symbol: position.symbol,
            });
            if (!result || result.error)
              throw result?.error || new Error("Opening order failed");
          }
          const row = result.data?.rows?.[0] ?? result.rows?.[0];
          const data = row?.data ?? {};
          const filled = Number(data.filled_quantity ?? 0);
          if (data.filled_quantity_known === false) openedKnown = false;
          else if (Number.isFinite(filled)) opened += filled;
          freeCollateral = nextFreeCollateral;
        } catch (error) {
          const wrapped = new Error(
            definitelyNotSent(error)
              ? stoppedText(errorMessageForDisplay(error))
              : opened > 0
                ? t("positions.reverse.partialOpeningPending", {
                    quantity: marketQuantity(opened, baseDp),
                    market,
                  })
                : t("positions.reverse.openingPending"),
          );
          toast.error(wrapped.message);
          onError?.(wrapped);
          return false;
        }
      }
      if (!openedKnown) {
        const error = new Error(
          t(
            opened > 0
              ? "positions.reverse.openingPartlyUnknown"
              : "positions.reverse.openingUnknown",
            {
              quantity: marketQuantity(opened, baseDp),
              market,
            },
          ),
        );
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      if (opened === 0) {
        const error = new Error(t("positions.reverse.openingZero", { market }));
        toast.error(error.message);
        onError?.(error);
        return false;
      }
      const side = isLong
        ? t("positions.positionSide.short")
        : t("positions.positionSide.long");
      const quantity = marketQuantity(opened, baseDp);
      toast.success(
        t("positions.reverse.success", {
          side,
          quantity,
          market,
        }),
      );
      onSuccess?.();
      return true;
    } catch (error: any) {
      const wrapped = new Error(
        closeComplete
          ? t("positions.reverse.closedNothing", {
              reason: errorMessageForDisplay(error),
            })
          : closeAttempted && !definitelyNotSent(error)
            ? t("positions.reverse.closingPending")
            : t("positions.reverse.nothingChanged", {
                reason: errorMessageForDisplay(error),
              }),
      );
      toast.error(wrapped.message);
      onError?.(wrapped);
      return false;
    } finally {
      reversingRef.current = false;
      setIsReversing(false);
      setStatusMessage(null);
    }
  }, [
    position,
    positionQty,
    reverseQty,
    isLong,
    doBatchCreateOrder,
    splitOrders,
    symbolInfo,
    validationError,
    onSuccess,
    onError,
    t,
    symbolMarketPrice,
  ]);

  // Get display information
  const displayInfo = useMemo(() => {
    if (!position || !symbolInfo) {
      return null;
    }

    const base = symbolInfo("base");
    const quote = symbolInfo("quote");
    const baseDp = symbolInfo("base_dp");
    const quoteDp = symbolInfo("quote_dp");
    const leverage = position.leverage || 1;

    return {
      symbol: position.symbol,
      base,
      quote,
      baseDp,
      quoteDp,
      positionQty: new Decimal(positionQty).todp(baseDp).toString(),
      reverseQty: new Decimal(reverseQty).todp(baseDp).toString(),
      markPrice: symbolMarketPrice
        ? new Decimal(symbolMarketPrice).todp(quoteDp).toString()
        : "--",
      leverage,
      isLong,
      unrealizedPnL,
      pnlNotionalDecimalPrecision,
    };
  }, [
    position,
    symbolMarketPrice,
    symbolInfo,
    positionQty,
    reverseQty,
    isLong,
    unrealizedPnL,
    pnlNotionalDecimalPrecision,
  ]);

  return {
    isEnabled,
    setEnabled,
    reversePosition,
    isReversing,
    displayInfo,
    positionQty,
    reverseQty,
    isLong,
    validationError,
    splitOrders,
    statusMessage,
  };
};

export type ReversePositionState = ReturnType<typeof useReversePositionScript>;
