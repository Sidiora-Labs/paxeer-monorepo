import {
  guardOpening,
  openingState,
  type OpeningTracker,
  type OpeningResult,
} from "./nativeOpening";
export {
  openingState,
  recoverOpening,
  openingEvent,
  type OpeningState,
} from "./nativeOpening";
import { freshTerms, checkBook, type MarketTerms } from "./nativeMarketFunding";
import { assertAvailable } from "./region";
import { writeContract } from "./hooks/perps/regionWrite";
import { markets as marketText } from "@paxeer-network/i18n/locale/module/markets";
import { isLimitReduction, marketPause } from "./marketPause";
import {
  formatUnits,
  parseUnits,
  numberToHex,
  decodeEventLog,
  type Hex,
  type ContractFunctionReturnType,
} from "viem";
import {
  PerpsPrecompileABI,
  TimeInForce,
} from "./core/network/abi/PerpsPrecompile";
import Decimal from "decimal.js";
import { PERPS_MARKETS, COLLATERAL_TOKENS } from "./core/perps/config";
import { PRECOMPILES } from "./core/network/precompiles";
import { paxeerChain } from "./core/chain";
import { getConnectedAddress } from "./core/viem/clients";
import { usePosition } from "./hooks/perps/usePosition";
import { ensureAllowance } from "./hooks/spot/useSpotApprovals";
import { usePerpsOrders } from "./hooks/perps/usePerpsOrders";
import { useQuoter } from "./hooks/perps/useQuoter";
import {
  expectOpenedPosition,
  markPositionLocallyClosed,
  refreshPositions,
} from "./hooks/perps/usePortfolioStats";
import { getNativeSnapshot } from "./runtime";
import {
  nativeFormLeverage,
  nativeLotSize,
  toNativeSymbol,
} from "./nativeMetadata";
import {
  planNativeOrder,
  nativeOrderFunding,
  NativeInsufficientBalanceError,
  type NativeOrder,
} from "./nativeOrderPlan";
import {
  planOrderReplacement,
  replacementAfterCancel,
  replacementQuantityText,
  type ExistingOrderDetails,
  type ReplacementMarket,
  type ReplacementRequest,
} from "./core/perps/orderReplacement";
import { traderFacingError } from "./core/perps/traderFacingError";
import {
  buildGetMarketConfig,
  buildPlaceLimitOrder,
  buildPlaceStopLimitOrder,
  type LimitOrderInput,
  type PerpsCall,
  type StopLimitOrderInput,
} from "./core/perps/calls";
import { planCloseSize, type CloseSizePlan } from "./core/perps/closeSize";
import { readableCloseFailure } from "./core/perps/closeRefusal";
import { classifyError, precompileErrorName } from "./core/errors/classify";
import { openToleranceBps } from "./core/perps/openTolerance";
import { slippageRefusalText, toleranceBound } from "./core/perps/marketBound";
import { highestPerpsFeeTier } from "./core/perps/feeTier";
import {
  getPendingTransactions,
  readContract,
  TransactionRevertedError,
  waitForTx,
} from "./hooks/perps/useContract";
import { nativeDeposit } from "./nativeClient";
export { planNativeOrder, type NativeOrder } from "./nativeOrderPlan";
export { nativeOrderFunding } from "./nativeOrderPlan";

export function nativeMarketId(symbol: string): bigint | undefined {
  const market = PERPS_MARKETS.find(
    (item) => item.symbol === toNativeSymbol(symbol),
  );
  return market === undefined ? undefined : BigInt(market.marketId);
}

/** Fetch one current mark for a retry after a conclusive slippage refusal. */
export async function refreshNativeMarkPrice(
  order: NativeOrder,
  leverage: number,
) {
  const current = getNativeSnapshot();
  const nativeSymbol = toNativeSymbol(order.symbol);
  const mark = current.markets.find(
    (row) => row.symbol === nativeSymbol,
  )?.mark_price;
  if (!Number.isFinite(mark)) throw new Error("Fresh market quote unavailable");
  const plan = planNativeOrder(
    order,
    Number(mark),
    leverage,
    nativeLotSize(order.symbol),
  );
  const market = await useQuoter().quoteMarket(plan.marketId);
  const value = Number(formatUnits(market.markPrice, 18));
  if (!Number.isFinite(value) || value <= 0)
    throw new Error("Fresh market quote unavailable");
  return value;
}

export type NativeFundingReview = {
  source: string;
  requiredAmount: bigint;
  depositAmount: bigint;
  terms?: MarketTerms;
};

export type NativeOrderReview = NativeFundingReview & {
  side: "BUY" | "SELL";
  quantity: bigint;
  market: string;
  price: bigint;
  leverage: bigint;
  collateralAmount: bigint;
};

export type NativeOrderSubmissionOptions = {
  beforeDeposit?: () => Promise<void | boolean>;
  beforeWalletFunding?: (funding: NativeOrderReview) => Promise<void | boolean>;
};

const WAD = 10n ** 18n;
const BPS = 10_000n;

function isTransactionRevertedError(error: unknown): boolean {
  return (
    error instanceof TransactionRevertedError ||
    (error !== null &&
      typeof error === "object" &&
      (error as { name?: unknown }).name === "TransactionRevertedError")
  );
}

const DEPOSIT_BALANCE_TEXT =
  "Your deposit went through and is in your trading balance.";
const DEPOSIT_NOT_SENT_TEXT =
  "Your deposit went through and is in your trading balance, but no order was placed.";

function markedDepositError(message: string, cause: unknown): Error {
  return Object.assign(traderFacingError(message, cause), {
    depositContext: true,
  });
}

function depositFailure(error: unknown, slippage?: number): Error {
  if ((error as { depositContext?: unknown } | null)?.depositContext)
    return error as Error;
  const classified = classifyError(error);
  if (isTransactionRevertedError(error)) {
    const sent = classified.message.toLowerCase().includes("sent")
      ? classified.message
      : `The order was sent and the venue refused it. ${classified.message}`;
    return markedDepositError(`${sent} ${DEPOSIT_BALANCE_TEXT}`, error);
  }
  if (precompileErrorName(error) === "PerpsSlippageExceeded")
    return markedDepositError(
      slippageRefusalText(slippage, { depositCompleted: true }),
      error,
    );
  const preflight =
    (error as { submissionPhase?: unknown } | null)?.submissionPhase ===
    "preflight";
  if (preflight || classified.code === "WALLET_USER_REJECTED")
    return markedDepositError(
      `${DEPOSIT_NOT_SENT_TEXT} ${classified.message}`,
      error,
    );
  return markedDepositError(
    `${classified.message} ${DEPOSIT_BALANCE_TEXT}`,
    error,
  );
}

type NativeQuote = import("./hooks/perps/useQuoter").OpenPositionQuote;

export interface ReceiptQuantity {
  known: boolean;
  quantity: string | null;
}

function eventBase(sizeUsd: unknown, price: unknown): bigint {
  if (typeof sizeUsd !== "bigint" || typeof price !== "bigint" || price <= 0n)
    return 0n;
  return (sizeUsd * WAD) / price;
}

function roundToLot(base: bigint, lotSize?: bigint): bigint {
  if (!lotSize || lotSize <= 0n) return base;
  const quotient = base / lotSize;
  const remainder = base % lotSize;
  return (remainder * 2n >= lotSize ? quotient + 1n : quotient) * lotSize;
}

/** Read only this user's fills and position events from the submitted receipt. */
export function receiptQuantity(
  receipt: { logs?: readonly unknown[] },
  account: string | null | undefined,
  lotSize?: bigint,
): ReceiptQuantity {
  if (!Array.isArray(receipt.logs) || !account)
    return { known: false, quantity: null };
  const owner = account.toLowerCase();
  let opened = 0n;
  let closed = 0n;
  let userFills = 0n;
  let userEvents = 0;
  let undecodableVenueLog = false;
  for (const raw of receipt.logs) {
    const logAddress = (raw as { address?: unknown }).address;
    if (
      typeof logAddress === "string" &&
      logAddress.toLowerCase() !== PRECOMPILES.perps.toLowerCase()
    )
      continue;
    try {
      const decoded = decodeEventLog({
        abi: PerpsPrecompileABI,
        data: (raw as { data: `0x${string}` }).data,
        topics: [
          ...(raw as { topics: readonly `0x${string}`[] }).topics,
        ] as any,
      });
      const args = decoded.args as Record<string, unknown>;
      if (
        decoded.eventName === "PositionOpened" &&
        typeof args.user === "string" &&
        args.user.toLowerCase() === owner
      ) {
        opened += eventBase(args.sizeUsd, args.entryPrice);
        userEvents += 1;
      } else if (
        decoded.eventName === "PositionClosed" &&
        (typeof args.user !== "string" || args.user.toLowerCase() === owner)
      ) {
        closed += eventBase(args.closedSizeUsd, args.exitPrice);
        userEvents += 1;
      } else if (
        decoded.eventName === "Fill" &&
        ((typeof args.taker === "string" &&
          args.taker.toLowerCase() === owner) ||
          (typeof args.maker === "string" &&
            args.maker.toLowerCase() === owner))
      ) {
        userFills += eventBase(args.sizeUsd, args.price);
        userEvents += 1;
      }
    } catch {
      if (typeof logAddress === "string") undecodableVenueLog = true;
    }
  }
  if (userEvents === 0 && undecodableVenueLog)
    return { known: false, quantity: null };
  // Fill records cover both sides of a flip, while position records are the
  // fallback for receipts that only expose the user's position changes.
  const base = userFills > 0n ? userFills : opened + closed;
  return {
    known: true,
    quantity: formatUnits(roundToLot(base, lotSize), 18),
  };
}
export async function executeNativeOrder(
  order: NativeOrder & { slippage?: number },
  options?: NativeOrderSubmissionOptions,
) {
  try {
    return await submitNativeOrder(order, options);
  } catch (error) {
    const failure = classifyError(error);
    if (failure.code !== "WALLET_USER_REJECTED") throw error;
    throw Object.assign(new Error(failure.message, { cause: error }), failure);
  }
}

function requireTradingPrice(symbol: string) {
  if (marketPause(symbol))
    throw traderFacingError(
      marketText["markets.pause.reason"] +
        ". " +
        marketText["markets.pause.limit"],
    );
}

export async function submitNativeOrder(
  order: NativeOrder & { slippage?: number },
  options?: NativeOrderSubmissionOptions,
) {
  assertAvailable(order.reduce_only === true ? "reduce" : "open");
  const state = getNativeSnapshot();
  const address = getConnectedAddress();
  if (
    !address ||
    !state.address ||
    address.toLowerCase() !== state.address.toLowerCase()
  )
    throw traderFacingError("Connect your wallet before trading.");
  if (state.chainId !== paxeerChain.id)
    throw traderFacingError("Switch to Paxeer Mainnet before trading.");
  const nativeSymbol = toNativeSymbol(order.symbol);
  if (!isLimitReduction(order.order_type ?? order.type, order.reduce_only))
    requireTradingPrice(nativeSymbol);
  const live = state.markets.find(
    (row) => row.symbol.toUpperCase() === nativeSymbol,
  );
  const leverage = order.leverage ?? nativeFormLeverage(state, order.symbol);
  if (order.reduce_only) {
    if (
      !["BUY", "SELL"].includes(order.side?.toUpperCase()) ||
      order.order_type_ext ||
      order.visible_quantity !== undefined
    )
      throw traderFacingError(
        "These close instructions are not available for this position.",
      );
    const closeOrderType = (
      order.order_type ??
      order.type ??
      "MARKET"
    ).toUpperCase();
    if (closeOrderType !== "MARKET" && closeOrderType !== "LIMIT")
      throw traderFacingError(
        "Use the position TP/SL controls for a conditional close.",
      );
    const isLong = order.side.toUpperCase() === "SELL";
    const candidates = state.positions.filter(
      (position) =>
        PERPS_MARKETS.find(
          (market) => market.marketId === Number(position.marketId),
        )?.symbol === nativeSymbol &&
        Boolean(position.isLong) === isLong &&
        (!order.native_position_id ||
          String(position.positionId) === String(order.native_position_id)),
    );
    if (candidates.length === 0)
      throw traderFacingError(
        "There is no open position this order could reduce.",
      );
    if (candidates.length !== 1)
      throw traderFacingError(
        "Choose the position you want to close from the Positions table.",
      );
    const position = candidates[0];
    const quantity = new Decimal(order.order_quantity ?? order.quantity ?? 0);
    if (!quantity.isFinite() || quantity.lte(0))
      throw traderFacingError("Enter a positive close quantity.");
    let plan: CloseSizePlan = { whole: true };
    let locallyClosed = false;
    let receipt;
    const isLimitClose =
      (order.order_type ?? order.type ?? "MARKET").toUpperCase() === "LIMIT";
    if (isLimitClose || !order.native_close_all) {
      const details = (await usePosition().getPositionDetails(
        BigInt(position.positionId),
      )) as ContractFunctionReturnType<
        typeof PerpsPrecompileABI,
        "view",
        "getPositionDetails"
      >;
      const config = (await readContract(
        buildGetMarketConfig(details.marketId),
      )) as ContractFunctionReturnType<
        typeof PerpsPrecompileABI,
        "view",
        "getMarketConfig"
      >;
      if (!order.native_close_all) {
        plan = planCloseSize({
          sizeBase: details.sizeBase,
          sizeUsdAtMark: details.sizeUsdAtMark,
          lotSize: config.lotSize,
          quantity: parseUnits(quantity.toFixed(18), 18),
        });
      }
      if (isLimitClose) {
        const rawPrice = order.order_price ?? "";
        const limitPrice = new Decimal(rawPrice);
        if (!limitPrice.isFinite() || limitPrice.lte(0))
          throw traderFacingError("Enter a positive order price.");
        const limitPriceWei = parseUnits(limitPrice.toFixed(18), 18);
        const targetBase = plan.whole ? details.sizeBase : plan.targetBase;
        const sizeUsd = (targetBase * limitPriceWei + WAD - 1n) / WAD;
        const input = {
          marketId: details.marketId,
          isLong: !Boolean(position.isLong),
          limitPrice: limitPriceWei,
          sizeUsd,
          leverage: details.leverage,
          collateralAmount: 0n,
          timeInForce: TimeInForce.GTC,
          reduceOnly: true,
          cloid: numberToHex(
            (BigInt(Date.now()) << 32n) | BigInt(++orderSequence),
            { size: 16 },
          ),
        };
        const journal = pendingTransactionHashes();
        try {
          receipt = await usePerpsOrders().placeLimitOrder(input);
        } catch (error) {
          if (newlyBroadcastHash(journal))
            throw traderFacingError(
              "The closing order was sent and is not confirmed yet. Check your open orders before confirming again.",
              error,
            );
          throw error;
        }
      }
    }
    if (!isLimitClose) {
      requireTradingPrice(nativeSymbol);
      try {
        receipt = plan.whole
          ? await usePosition().closePosition(
              BigInt(position.positionId),
              order.slippage === undefined
                ? undefined
                : openToleranceBps(order.slippage),
            )
          : await usePosition().partialClose(
              BigInt(position.positionId),
              plan.closeSizeUsd,
              order.slippage === undefined
                ? undefined
                : openToleranceBps(order.slippage),
            );
      } catch (error) {
        if (
          isTransactionRevertedError(error) &&
          precompileErrorName(error) === "PerpsSlippageExceeded"
        )
          throw traderFacingError(
            slippageRefusalText(order.slippage, { transactionSent: true }),
            error,
          );
        throw readableCloseFailure(error);
      }
      locallyClosed = plan.whole;
    }
    if (locallyClosed) markPositionLocallyClosed(position.positionId);
    if (!receipt)
      throw traderFacingError(
        "The close transaction did not return a receipt.",
      );
    refreshPositions(receipt.blockNumber);
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent("paxeer-network:transaction", {
          detail: { blockNumber: receipt.blockNumber },
        }),
      );
    const observed = receiptQuantity(
      receipt,
      address,
      nativeLotSize(order.symbol),
    );
    return {
      success: true,
      data: {
        transaction_hash: receipt.transactionHash,
        filled_quantity: observed.quantity,
        filled_quantity_known: observed.known,
        block_number: receipt.blockNumber.toString(),
      },
      timestamp: Date.now(),
    };
  }
  const planned = planNativeOrder(
    order,
    live?.mark_price ?? Number.NaN,
    leverage,
    nativeLotSize(order.symbol),
  );
  if (
    planned.type === "MARKET" &&
    !order.native_quote_id &&
    options?.beforeWalletFunding
  ) {
    const quote = await prepareNativeQuote(order, live!.mark_price, leverage);
    order = { ...order, native_quote_id: quote.id };
  }
  const bound =
    planned.type === "MARKET" ? takeNativeQuote(order, leverage) : null;
  const submissionPlan = bound?.plan ?? planned;
  let slippageBps =
    planned.type === "MARKET"
      ? bound?.estimated
        ? 0
        : openToleranceBps(order.slippage)
      : undefined;
  const perform = async (
    tracker?: OpeningTracker,
    finish?: (
      receipt: Awaited<ReturnType<typeof waitForTx>>,
    ) => Promise<OpeningResult | undefined>,
  ) => {
    const fundingForAccount = () => {
      const current = getNativeSnapshot();
      if (
        getConnectedAddress()?.toLowerCase() !== address.toLowerCase() ||
        current.address?.toLowerCase() !== address.toLowerCase() ||
        current.chainId !== paxeerChain.id
      )
        throw traderFacingError(
          "Your wallet or network changed while preparing the order. Try again.",
        );
      if (bound?.closeOnly)
        return {
          source: "margin" as const,
          requiredAmount: 0n,
          depositAmount: 0n,
        };
      const funding = nativeOrderFunding(
        planned,
        order.native_free_collateral ?? current.freeCollateral,
        order.native_free_collateral === undefined
          ? current.walletBalances.USDC
          : "0",
        leverage,
        current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
      );
      const accepted = order.native_agreement;
      if (
        accepted &&
        bound &&
        funding.source === "insufficient" &&
        funding.wallet >= BigInt(accepted.amount) &&
        funding.margin + BigInt(accepted.amount) >= funding.executionMinimum
      )
        return { ...funding, source: funding.margin ? "split" : "wallet" };
      if (funding.source === "insufficient")
        throw new NativeInsufficientBalanceError();
      return funding;
    };
    let funding = fundingForAccount();
    const fundedMarket =
      !!bound &&
      !bound.closeOnly &&
      (funding.source === "wallet" ||
        funding.source === "split" ||
        !!order.native_agreement);
    let agreement = order.native_agreement;
    const reviewed = bound?.terms;
    const needsReview = () =>
      traderFacingError(
        "Funding or price changed. Review and agree to the new amount before signing.",
      );
    let depositCompleted = false;
    let reviewedWalletAmount: bigint | undefined;
    let reviewedFundingSource: string | undefined;
    const review = options?.beforeWalletFunding;
    if (review) {
      const approved = await review({
        ...funding,
        ...(reviewed?.funding.source === "wallet" && funding.source === "wallet"
          ? reviewed.funding
          : {}),
        terms: reviewed,
        side: planned.isLong ? "BUY" : "SELL",
        quantity: planned.quantityBase,
        market: planned.symbol,
        price: planned.limitPrice,
        leverage: planned.leverage,
        collateralAmount: planned.collateralAmount,
      });
      if (approved === false)
        return {
          success: false,
          data: { cancelled: true },
          timestamp: Date.now(),
        };
      if (
        fundedMarket &&
        approved === true &&
        reviewed &&
        reviewed.funding.source === funding.source &&
        bound &&
        (funding.source === "wallet" || funding.source === "split")
      ) {
        agreement = {
          key: bound.key,
          source: funding.source,
          amount: reviewed.funding.depositAmount.toString(),
          price: reviewed.price.toString(),
          approval: reviewed.allowance < reviewed.funding.depositAmount,
        };
      }
      reviewedFundingSource = funding.source;
      if (funding.source === "split" || funding.source === "wallet")
        reviewedWalletAmount =
          funding.source === "split"
            ? funding.depositAmount
            : funding.requiredAmount;
    } else if (
      !fundedMarket &&
      funding.source === "split" &&
      options?.beforeDeposit
    ) {
      const reviewed = await options.beforeDeposit();
      if (reviewed === false)
        return {
          success: false,
          data: { cancelled: true },
          timestamp: Date.now(),
        };
    }
    if (funding.source === "split" || funding.source === "wallet") {
      funding = fundingForAccount();
    }
    if (reviewedFundingSource === "margin" && funding.source !== "margin")
      throw traderFacingError(
        "Funding changed after confirmation. Confirm the new amount and try again.",
      );
    if (!fundedMarket && reviewedWalletAmount !== undefined) {
      const currentWalletAmount =
        funding.source === "split"
          ? funding.depositAmount
          : funding.source === "wallet"
            ? funding.requiredAmount
            : 0n;
      if (currentWalletAmount > reviewedWalletAmount)
        throw traderFacingError(
          "Funding increased after confirmation. Confirm the new amount and try again.",
        );
    }
    let terms: MarketTerms | undefined;
    if (bound && fundedMarket) {
      if (
        !agreement ||
        agreement.key !== bound.key ||
        !reviewed ||
        agreement.source !== funding.source ||
        (reviewed.funding.source !== "insufficient" &&
          agreement.source !== reviewed.funding.source)
      )
        throw needsReview();
      // Keep the signed transfer and the fixed price tied to the displayed terms.
      const cap = BigInt(agreement.amount);
      const shownPrice = BigInt(agreement.price);
      const refreshedPrice = bound.quote.entryPrice;
      const agreedPrice =
        agreement.source === "wallet" &&
        (planned.isLong
          ? refreshedPrice < shownPrice
          : refreshedPrice > shownPrice)
          ? refreshedPrice
          : shownPrice;
      const refresh = async (afterApproval: boolean) => {
        const next = await freshTerms(planned, address, leverage, agreedPrice);
        fundingForAccount();
        checkBook(next, planned);
        const f = next.funding;
        if (
          (f.margin === 0n ? "wallet" : "split") !== agreement!.source ||
          cap <= 0n ||
          cap > f.wallet ||
          f.margin + cap < f.executionMinimum ||
          (next.allowance < cap && (afterApproval || !agreement!.approval))
        )
          throw needsReview();
        return next;
      };
      terms = await refresh(false);
      funding = {
        ...funding,
        requiredAmount: cap + terms.funding.margin,
        depositAmount: cap,
      };
      if (tracker) {
        const before = tracker.before;
        tracker.before = (owner, method) =>
          before(owner, method, async () => {
            if (
              method === "deposit" ||
              method === "placeLimitOrder" ||
              method === "approve"
            ) {
              const fresh = await refresh(method !== "approve");
              if (
                method === "placeLimitOrder" &&
                fresh.sizeUsdAtLimit >
                  (cap * 10n ** 12n * planned.leverage) / WAD
              )
                throw needsReview();
            }
            requireTradingPrice(nativeSymbol);
          });
      }
    }
    requireTradingPrice(nativeSymbol);
    if (funding.source === "split") {
      await nativeDeposit({
        ...(tracker && { opening: tracker }),
        token: "USDC",
        amount: formatUnits(
          funding.depositAmount,
          COLLATERAL_TOKENS.usdc.decimals,
        ),
        decimals: COLLATERAL_TOKENS.usdc.decimals,
      });
      const current = getNativeSnapshot();
      if (
        getConnectedAddress()?.toLowerCase() !== address.toLowerCase() ||
        current.address?.toLowerCase() !== address.toLowerCase() ||
        current.chainId !== paxeerChain.id
      )
        throw traderFacingError(
          `${DEPOSIT_BALANCE_TEXT} Your wallet or network changed after the deposit. Try again.`,
        );
      depositCompleted = true;
    }
    let receipt;
    if (funding.source === "wallet") {
      await ensureAllowance({
        ...(tracker && { opening: tracker }),
        token: planned.collateralToken,
        owner: address,
        spender: PRECOMPILES.perps,
        amount: funding.requiredAmount,
      });
      if (terms) {
        fundingForAccount();
        if (terms.allowance < funding.requiredAmount)
          terms = await freshTerms(planned, address, leverage, terms.price);
        checkBook(terms, planned);
        const amount = funding.requiredAmount;
        if (
          terms.allowance < amount ||
          terms.funding.margin ||
          terms.funding.executionMinimum > amount ||
          amount * 10n ** 12n * planned.leverage < terms.sizeUsdAtLimit * WAD
        )
          throw needsReview();
      }
      const tail = [
        terms?.sizeUsdAtLimit ?? planned.sizeUsd,
        planned.leverage,
        planned.collateralToken,
        funding.requiredAmount,
      ] as const;
      const call =
        planned.type === "LIMIT" || planned.type === "MARKET"
          ? {
              functionName: "placeLimitOrder" as const,
              args: [
                planned.marketId,
                planned.isLong,
                terms?.price ?? planned.limitPrice,
                ...tail,
              ] as const,
            }
          : {
              functionName: "placeStopLimitOrder" as const,
              args: [
                planned.marketId,
                planned.isLong,
                planned.triggerPrice,
                planned.limitPrice,
                ...tail,
              ] as const,
            };
      const contractCall = {
        address: PRECOMPILES.perps,
        abi: PerpsPrecompileABI,
        ...call,
      } satisfies
        | PerpsCall<"placeLimitOrder">
        | PerpsCall<"placeStopLimitOrder">;
      requireTradingPrice(nativeSymbol);
      receipt = await waitForTx(
        await writeContract(
          tracker ? { ...contractCall, opening: tracker } : contractCall,
        ),
      );
    } else if (bound) {
      try {
        let quote = bound.quote;
        if (depositCompleted && !bound.estimated) {
          try {
            quote = await useQuoter().quoteOpenPosition({
              ...submissionPlan,
              account: address,
              collateralAmount: funding.requiredAmount,
            });
          } catch (error) {
            if (precompileErrorName(error) !== "PerpsSlippageExceeded") {
              if (depositCompleted) throw depositFailure(error, order.slippage);
              throw error;
            }
            const market = await useQuoter().quoteMarket(
              submissionPlan.marketId,
            );
            const current = getNativeSnapshot();
            quote = estimateBoundQuote(
              submissionPlan,
              funding.requiredAmount,
              market.markPrice,
              openToleranceBps(order.slippage),
              market.maintenanceMarginBps,
              current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
              market.fundingRate24h,
            );
            slippageBps = 0;
          }
        }
        if (bound.closeOnly && bound.closePositionId !== undefined) {
          const currentPosition = getNativeSnapshot().positions.find(
            (candidate) =>
              String(candidate.positionId) === String(bound.closePositionId),
          );
          if (
            !currentPosition ||
            !sameNativeLotSize(
              nativePositionBase(currentPosition),
              submissionPlan.quantityBase,
              nativeLotSize(order.symbol),
            )
          )
            throw traderFacingError(
              "Your position changed since the quote. Check it and try again.",
            );
        }
        requireTradingPrice(nativeSymbol);
        receipt =
          bound.closeOnly && bound.closePositionId !== undefined
            ? await usePosition().closePosition(
                bound.closePositionId,
                order.slippage === undefined
                  ? undefined
                  : openToleranceBps(order.slippage),
              )
            : await usePosition().openPosition(
                {
                  marketId: submissionPlan.marketId,
                  collateralAmount: submissionPlan.collateralAmount,
                  leverage: submissionPlan.leverage,
                  isLong: submissionPlan.isLong,
                  quote: {
                    entryPrice: quote.entryPrice,
                    sizeUsd: submissionPlan.sizeUsd,
                  },
                  slippageBps,
                  reduceOnly: false,
                },
                tracker,
              );
      } catch (error) {
        if (depositCompleted) {
          if ((error as { depositContext?: unknown } | null)?.depositContext)
            throw error;
          if (precompileErrorName(error) === "PerpsSlippageExceeded")
            throw isTransactionRevertedError(error)
              ? markedDepositError(
                  `${slippageRefusalText(order.slippage, {
                    transactionSent: true,
                  })} ${DEPOSIT_BALANCE_TEXT}`,
                  error,
                )
              : markedDepositError(
                  slippageRefusalText(order.slippage, {
                    depositCompleted: true,
                  }),
                  error,
                );
          throw depositFailure(error, order.slippage);
        }
        if (precompileErrorName(error) === "PerpsSlippageExceeded")
          throw traderFacingError(
            slippageRefusalText(order.slippage, {
              depositCompleted,
              transactionSent: isTransactionRevertedError(error),
            }),
            error,
          );
        throw error;
      }
    } else {
      requireTradingPrice(nativeSymbol);
      const input = {
        marketId: planned.marketId,
        isLong: planned.isLong,
        limitPrice: planned.limitPrice,
        sizeUsd: planned.sizeUsd,
        leverage: planned.leverage,
        collateralAmount: planned.collateralAmount,
        timeInForce: TimeInForce.GTC,
        reduceOnly: false,
        cloid: numberToHex(
          (BigInt(Date.now()) << 32n) | BigInt(++orderSequence),
          { size: 16 },
        ),
      };
      receipt =
        planned.type === "LIMIT"
          ? await usePerpsOrders().placeLimitOrder(input)
          : await usePerpsOrders().placeStopLimitOrder({
              ...input,
              triggerPrice: planned.triggerPrice,
            });
    }
    const result = await finish?.(receipt);
    const observed = result
      ? { known: true, quantity: result.filled }
      : receiptQuantity(receipt, address, nativeLotSize(order.symbol));
    if (observed.known && Number(observed.quantity) > 0)
      expectOpenedPosition(receipt.blockNumber);
    refreshPositions(receipt.blockNumber);
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent("paxeer-network:transaction", {
          detail: { blockNumber: receipt.blockNumber },
        }),
      );
    return {
      success: true,
      data: {
        transaction_hash: receipt.transactionHash,
        ...(result && {
          order_id: result.id,
          open_quantity: result.remaining,
          requested_quantity: result.requested,
        }),
        filled_quantity: observed.quantity,
        filled_quantity_known: observed.known,
        block_number: receipt.blockNumber.toString(),
      },
      timestamp: Date.now(),
    };
  };
  if (bound && !bound.closeOnly && typeof window !== "undefined") {
    return guardOpening(
      address,
      {
        symbol: planned.symbol,
        market: String(planned.marketId),
        requested: formatUnits(planned.quantityBase, 18),
        isLong: planned.isLong,
        fixed: bound.terms?.funding.source === "wallet",
        lotSize: bound.terms?.lotSize.toString(),
      },
      perform,
    );
  }
  if (
    !bound?.closeOnly &&
    typeof window !== "undefined" &&
    window.localStorage &&
    openingState(address).pending
  )
    throw traderFacingError(
      "Check the previous wallet request before placing another order.",
    );
  return perform();
}
export async function cancelNativeOrder(orderId: string) {
  if (!getConnectedAddress())
    throw traderFacingError("Connect your wallet before cancelling an order.");
  if (!/^\d+$/.test(orderId))
    throw traderFacingError(
      "Choose the order to cancel from the Orders table.",
    );
  // The keeper takes a cancelled stop loss or take profit off its position and
  // leaves the other side standing (triggers.go, detachOrderLeg).
  const receipt = await usePerpsOrders().cancelOrder(BigInt(orderId));
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("paxeer-network:transaction", {
        detail: {
          kind: "order-cancelled",
          orderId: String(orderId),
          blockNumber: receipt.blockNumber,
        },
      }),
    );
  return {
    success: true,
    data: { transaction_hash: receipt.transactionHash },
    timestamp: Date.now(),
  };
}

/** getOrder has separate outputs, so viem answers a list in the ABI's order. */
async function readOrderSummary(
  orders: ReturnType<typeof usePerpsOrders>,
  orderId: bigint,
) {
  const row = (await orders.getOrder(orderId)) as unknown as readonly unknown[];
  return {
    collateralToken: row[8] as `0x${string}`,
    collateralAmount: row[9] as bigint,
    active: row[10] === true,
  };
}

/** Cancel the TP/SL rows shown: both sides of one position go in one transaction. */
export async function cancelNativeTpSlRows(rows: readonly any[]) {
  const pairs = new Map<string, any[]>();
  for (const row of rows) {
    const key = String(row.native_position_id ?? `order-${row.order_id}`);
    pairs.set(key, [...(pairs.get(key) ?? []), row]);
  }
  const results: unknown[] = [];
  for (const [positionId, pair] of pairs) {
    if (pair.length === 1) {
      results.push(
        await cancelNativeOrder(
          String(pair[0].order_id ?? pair[0].algo_order_id),
        ),
      );
      continue;
    }
    const receipt = await usePerpsOrders().setPositionTpSl({
      positionId: BigInt(positionId),
      // an attached order trades against its position
      isLong: !pair[0].native_is_long,
      takeProfitPrice: 0n,
      stopLossPrice: 0n,
    });
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent("paxeer-network:transaction", {
          detail: { kind: "order-cancelled", blockNumber: receipt.blockNumber },
        }),
      );
    results.push(receipt);
  }
  return results;
}

export async function replaceNativeLimitOrder(
  orderId: string,
  request: ReplacementRequest,
) {
  const address = getConnectedAddress();
  if (!address)
    throw traderFacingError("Connect your wallet before editing an order.");
  if (!/^\d+$/.test(orderId))
    throw traderFacingError("Choose the order to edit from the Orders table.");

  const orders = usePerpsOrders();
  const pendingKey = `${address.toLowerCase()}:${orderId}`;
  prunePendingReplacements(address, pendingKey);
  const pending = pendingReplacements.get(pendingKey);
  if (pending)
    return retryReplacement(orders, address, pendingKey, pending, request);
  const [summary, details] = await Promise.all([
    readOrderSummary(orders, BigInt(orderId)),
    orders.getOrderDetails(BigInt(orderId)),
  ]);
  const existing = { ...(details as any), ...summary } as any;
  const market = PERPS_MARKETS.find(
    (row) => row.marketId === Number(existing.marketId),
  );
  if (market && !existing.reduceOnly) requireTradingPrice(market.symbol);
  const dialogFilledQuantity = existing.filledBase;
  const config = (await readContract(
    buildGetMarketConfig(existing.marketId),
  )) as any;
  const { snapshot, units } = availableCollateral();
  const beforeCancel = (await orders.getOrderDetails(BigInt(orderId))) as any;
  const plan = planOrderReplacement({
    existing: { ...existing, ...beforeCancel },
    request,
    market: {
      tickSize: config.tickSize,
      lotSize: config.lotSize,
      symbol: config.symbol,
    },
    availableCollateral: units,
    oldCollateralAmount: existing.collateralAmount,
    takerBps: snapshot.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
  });
  const attempt: ReplacementAttempt = {
    existing: { ...existing, ...beforeCancel } as ExistingOrderDetails,
    market: {
      tickSize: config.tickSize,
      lotSize: config.lotSize,
      symbol: config.symbol,
    },
    oldCollateralAmount: existing.collateralAmount,
    takerBps: snapshot.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
    plan: { ...plan, filledQuantity: dialogFilledQuantity },
    cloid: newReplacementCloid(),
    phase: "cancelling",
    createdAt: Date.now(),
  };

  // Probe the exact placeOrder call before cancelling. Only deterministic
  // input and market reverts are safe reasons to stop the edit here.
  assertAvailable(attempt.plan.reduceOnly ? "reduce" : "open");
  await simulateReplacement(address, attempt);
  if (market && !existing.reduceOnly) requireTradingPrice(market.symbol);

  const cancelJournal = pendingTransactionHashes();
  let cancelReceipt;
  try {
    cancelReceipt = await orders.cancelOrder(BigInt(orderId));
  } catch (cause) {
    const cancelHash = newlyBroadcastHash(cancelJournal);
    if (!cancelHash) throw cause;
    attempt.phase = "cancel-unknown";
    attempt.cancelHash = cancelHash;
    pendingReplacements.set(pendingKey, attempt);
    throw replacementCancelUnknownFailure(cause);
  }

  return continueAfterCancel(
    orders,
    address,
    pendingKey,
    attempt,
    cancelReceipt.transactionHash,
  );
}

type ReplacementAttempt = {
  existing: ExistingOrderDetails;
  market: ReplacementMarket;
  oldCollateralAmount: bigint;
  takerBps: number;
  plan: ReturnType<typeof planOrderReplacement>;
  cloid: Hex;
  phase: "cancelling" | "cancel-unknown" | "cancelled" | "replacement-unknown";
  cancelHash?: Hex;
  replacementHash?: Hex;
  cancelFilledBase?: bigint;
  createdAt: number;
};

const REPLACEMENT_SIMULATION_STOP_ERRORS = new Set([
  "PerpsInvalidParams",
  "PerpsPriceStale",
  "PerpsZeroAmount",
  "PerpsUnsupportedCollateral",
  "PerpsMinOrderValue",
  "PerpsLotSize",
  "PerpsTickSize",
  "PerpsMaxOrderValue",
  "PerpsLeverageTooHigh",
  "PerpsInvalidTimeInForce",
  "PerpsInvalidOrderType",
  "PerpsInvalidTriggerPrice",
  "PerpsCrossMarginOnly",
  "PerpsDuplicateCloid",
  "PerpsUnauthorized",
  "PerpsNoAccount",
  "PerpsZeroAddress",
  "PerpsMarketDisabled",
  "PerpsPaused",
  "PerpsUnknownMarket",
]);
const REPLACEMENT_SIMULATION_TIMEOUT_MS = 3_000;

function replacementOrderInput(attempt: ReplacementAttempt): LimitOrderInput {
  return {
    marketId: attempt.plan.marketId,
    isLong: attempt.plan.isLong,
    limitPrice: attempt.plan.limitPrice,
    sizeUsd: attempt.plan.sizeUsd,
    leverage: attempt.plan.leverage,
    collateralAmount: attempt.plan.collateralAmount,
    timeInForce: attempt.plan.timeInForce as TimeInForce,
    reduceOnly: attempt.plan.reduceOnly,
    cloid: attempt.cloid,
  };
}

function replacementCall(attempt: ReplacementAttempt) {
  const input = replacementOrderInput(attempt);
  return attempt.plan.orderType === 1
    ? buildPlaceStopLimitOrder({
        ...input,
        triggerPrice: attempt.plan.triggerPrice,
      } satisfies StopLimitOrderInput)
    : buildPlaceLimitOrder(input);
}

function replacementSimulationFailure(cause: unknown): Error {
  const classified = classifyError(cause);
  return traderFacingError(
    `${classified.message} Your order is unchanged.`,
    cause,
  );
}

async function simulateReplacement(
  address: `0x${string}`,
  attempt: ReplacementAttempt,
) {
  const simulation = readContract({
    ...replacementCall(attempt),
    account: address,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      simulation,
      new Promise<never>((resolve) => {
        timer = setTimeout(
          resolve,
          REPLACEMENT_SIMULATION_TIMEOUT_MS,
        ) as unknown as ReturnType<typeof setTimeout>;
      }),
    ]);
  } catch (cause) {
    const errorName = precompileErrorName(cause);
    if (errorName && REPLACEMENT_SIMULATION_STOP_ERRORS.has(errorName))
      throw replacementSimulationFailure(cause);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const pendingReplacements = new Map<string, ReplacementAttempt>();
const PENDING_REPLACEMENT_MAX_AGE_MS = 10 * 60_000;

function newReplacementCloid(): Hex {
  return numberToHex((BigInt(Date.now()) << 32n) | BigInt(++orderSequence), {
    size: 16,
  });
}

function pendingTransactionHashes() {
  return new Set(getPendingTransactions().map((record) => record.hash));
}

function newlyBroadcastHash(before: Set<Hex>): Hex | undefined {
  return getPendingTransactions().find((record) => !before.has(record.hash))
    ?.hash;
}

function prunePendingReplacements(address: `0x${string}`, currentKey: string) {
  const now = Date.now();
  for (const [key, attempt] of pendingReplacements) {
    if (
      now - attempt.createdAt > PENDING_REPLACEMENT_MAX_AGE_MS ||
      (key !== currentKey && !key.startsWith(`${address.toLowerCase()}:`))
    ) {
      pendingReplacements.delete(key);
    }
  }
}

export function discardNativeOrderReplacement(orderId?: string) {
  const address = getConnectedAddress();
  if (!address) return;
  if (orderId === undefined) {
    for (const [key, attempt] of pendingReplacements) {
      if (
        key.startsWith(`${address.toLowerCase()}:`) &&
        attempt.phase !== "cancel-unknown" &&
        attempt.phase !== "replacement-unknown"
      )
        pendingReplacements.delete(key);
    }
    return;
  }
  const key = `${address.toLowerCase()}:${orderId}`;
  const attempt = pendingReplacements.get(key);
  if (
    attempt?.phase !== "cancel-unknown" &&
    attempt?.phase !== "replacement-unknown"
  )
    pendingReplacements.delete(key);
}

function replacementCancelUnknownFailure(cause: unknown): Error {
  return traderFacingError(
    "The cancellation was sent, but it is not confirmed yet. The old order may still be open, so no replacement was sent. Confirm again to check.",
    cause,
  );
}

function replacementAfterCancelReadFailure(cause: unknown): Error {
  return traderFacingError(
    "The old order was cancelled, but its final filled quantity could not be read. No replacement was sent. Confirm again to retry the read.",
    cause,
  );
}

function replacementSentUnconfirmedFailure(cause: unknown): Error {
  return traderFacingError(
    "The replacement was sent and is not confirmed yet. Check your open orders before confirming again.",
    cause,
  );
}

function replacementStillUnknownFailure(cause?: unknown): Error {
  return traderFacingError(
    "The replacement transaction outcome is still unknown, so no further replacement was sent. Confirm again after it is confirmed.",
    cause,
  );
}

function replacementDuplicateFailure(cause: unknown): Error {
  return traderFacingError(
    "The replacement client id is already in use, but its order could not be read. No further replacement was sent while that outcome is unresolved.",
    cause,
  );
}

function isDuplicateCloidError(cause: unknown): boolean {
  let text = cause instanceof Error ? cause.message : String(cause);
  if (cause && typeof cause === "object") {
    try {
      text += ` ${JSON.stringify(cause)}`;
    } catch {
      // Keep the message check when the wallet error is not serializable.
    }
  }
  const name =
    cause && typeof cause === "object" && "name" in cause
      ? String((cause as { name?: unknown }).name)
      : "";
  return `${name} ${text}`.toLowerCase().includes("perpsduplicatecloid");
}

function replacementWasNotPlacedFailure(cause: unknown): Error {
  const classified = classifyError(cause);
  if (classified.code === "WALLET_USER_REJECTED") {
    return traderFacingError(
      "The old order was cancelled. You declined the replacement wallet request, so no replacement was sent.",
      cause,
    );
  }
  if (classified.code === "RPC_REVERT") {
    return traderFacingError(
      "The old order was cancelled. The replacement transaction reverted, so no replacement stands.",
      cause,
    );
  }
  return traderFacingError(
    `The old order was cancelled, but the replacement was not placed. ${classified.message} You can place it again with the values you entered.`,
    cause,
  );
}

async function findReplacementOrder(
  orders: ReturnType<typeof usePerpsOrders>,
  address: `0x${string}`,
  cloid: Hex,
) {
  const ids = await orders.getUserOrderIds(address);
  for (const id of ids) {
    const details = (await orders.getOrderDetails(id)) as any;
    if (String(details.cloid).toLowerCase() === cloid.toLowerCase())
      return details;
  }
  return undefined;
}

/**
 * The replacement is placed from deposited funds, so the wallet's own do not
 * count: the old order must not go for a replacement that cannot follow.
 */
function availableCollateral() {
  const snapshot = getNativeSnapshot();
  return {
    snapshot,
    units: BigInt(
      new Decimal(snapshot.freeCollateral ?? 0)
        .mul(1_000_000)
        .floor()
        .toFixed(0),
    ),
  };
}

function replanReplacement(
  attempt: ReplacementAttempt,
  request: ReplacementRequest,
) {
  const { snapshot, units } = availableCollateral();
  attempt.takerBps = snapshot.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps;
  attempt.plan = planOrderReplacement({
    existing: attempt.existing,
    request,
    market: attempt.market,
    availableCollateral: units,
    // The cancelled order's collateral is already included in freeCollateral.
    oldCollateralAmount: 0n,
    takerBps: attempt.takerBps,
  });
  if (attempt.cancelFilledBase !== undefined)
    attempt.plan.filledQuantity = attempt.cancelFilledBase;
}

async function reconcileAfterCancel(
  orders: ReturnType<typeof usePerpsOrders>,
  pendingKey: string,
  attempt: ReplacementAttempt,
) {
  const orderId = BigInt(pendingKey.slice(pendingKey.lastIndexOf(":") + 1));
  let afterCancel;
  try {
    afterCancel = (await orders.getOrderDetails(orderId)) as any;
  } catch (cause) {
    attempt.phase = "cancelled";
    pendingReplacements.set(pendingKey, attempt);
    throw replacementAfterCancelReadFailure(cause);
  }
  const baseline = attempt.cancelFilledBase ?? attempt.plan.filledQuantity;
  const cancelOutcome = replacementAfterCancel(
    { ...attempt.plan, filledQuantity: baseline },
    afterCancel.filledBase,
  );
  attempt.cancelFilledBase = afterCancel.filledBase;
  attempt.plan.filledQuantity = afterCancel.filledBase;
  attempt.phase = "cancelled";
  pendingReplacements.set(pendingKey, attempt);
  if (!cancelOutcome.place) {
    return {
      success: true,
      data: {
        filled_quantity: replacementQuantityText(
          cancelOutcome.filledDuringCancel,
        ),
        replacement_quantity: replacementQuantityText(
          attempt.plan.quantity > cancelOutcome.filledDuringCancel
            ? attempt.plan.quantity - cancelOutcome.filledDuringCancel
            : 0n,
        ),
        replacement_pending: true,
      },
      timestamp: Date.now(),
    };
  }
  return undefined;
}

async function continueAfterCancel(
  orders: ReturnType<typeof usePerpsOrders>,
  address: `0x${string}`,
  pendingKey: string,
  attempt: ReplacementAttempt,
  cancelHash: Hex,
) {
  const pendingResult = await reconcileAfterCancel(orders, pendingKey, attempt);
  if (pendingResult)
    return {
      ...pendingResult,
      data: { ...pendingResult.data, transaction_hash: cancelHash },
    };
  return sendReplacement(orders, address, pendingKey, attempt);
}

async function retryReplacement(
  orders: ReturnType<typeof usePerpsOrders>,
  address: `0x${string}`,
  pendingKey: string,
  attempt: ReplacementAttempt,
  request: ReplacementRequest,
) {
  let cancelReconciled = false;
  if (attempt.phase === "cancel-unknown") {
    try {
      if (attempt.cancelHash) {
        try {
          await waitForTx(attempt.cancelHash);
        } catch (cause) {
          if (cause instanceof TransactionRevertedError) {
            pendingReplacements.delete(pendingKey);
            throw traderFacingError(
              "The old order cancellation reverted, so no replacement was sent.",
              cause,
            );
          }
        }
      }
      const current = await readOrderSummary(
        orders,
        BigInt(pendingKey.slice(pendingKey.lastIndexOf(":") + 1)),
      );
      if (current.active)
        throw replacementCancelUnknownFailure(
          new Error("The old order is still active."),
        );
      attempt.phase = "cancelled";
    } catch (cause) {
      if (
        cause instanceof Error &&
        (cause.message.startsWith("The cancellation was sent") ||
          cause.message.startsWith("The old order cancellation reverted"))
      )
        throw cause;
      throw replacementCancelUnknownFailure(cause);
    }
  }
  if (attempt.phase === "cancelled") {
    const pendingResult = await reconcileAfterCancel(
      orders,
      pendingKey,
      attempt,
    );
    if (pendingResult) return pendingResult;
    cancelReconciled = true;
  }
  if (attempt.phase === "replacement-unknown") {
    let receiptConfirmed = false;
    let replacementReverted = false;
    if (attempt.replacementHash) {
      try {
        await waitForTx(attempt.replacementHash);
        receiptConfirmed = true;
      } catch (cause) {
        if (cause instanceof TransactionRevertedError) {
          attempt.phase = "cancelled";
          attempt.replacementHash = undefined;
          replacementReverted = true;
        }
      }
    }
    const found = await findReplacementOrder(orders, address, attempt.cloid);
    if (found) {
      pendingReplacements.delete(pendingKey);
      return replacementSuccess(attempt);
    }
    if (receiptConfirmed) {
      pendingReplacements.delete(pendingKey);
      return replacementSuccess(attempt);
    }
    if (!replacementReverted) throw replacementStillUnknownFailure();
  }
  if (attempt.phase === "cancelled" && !cancelReconciled) {
    const pendingResult = await reconcileAfterCancel(
      orders,
      pendingKey,
      attempt,
    );
    if (pendingResult) return pendingResult;
  }
  replanReplacement(attempt, request);
  return sendReplacement(orders, address, pendingKey, attempt);
}

function replacementSuccess(attempt: ReplacementAttempt) {
  return {
    success: true,
    data: {
      ...(attempt.replacementHash
        ? { transaction_hash: attempt.replacementHash }
        : {}),
      filled_quantity: "0",
      replaced_quantity: replacementQuantityText(attempt.plan.quantity),
    },
    timestamp: Date.now(),
  };
}

async function sendReplacement(
  orders: ReturnType<typeof usePerpsOrders>,
  address: `0x${string}`,
  pendingKey: string,
  attempt: ReplacementAttempt,
) {
  const journal = pendingTransactionHashes();
  try {
    const result = await submitReplacement(orders, attempt);
    pendingReplacements.delete(pendingKey);
    return result;
  } catch (cause) {
    const replacementHash = newlyBroadcastHash(journal);
    if (replacementHash) {
      attempt.replacementHash = replacementHash;
      const found = await findReplacementOrder(
        orders,
        address,
        attempt.cloid,
      ).catch(() => undefined);
      if (found) {
        pendingReplacements.delete(pendingKey);
        return replacementSuccess(attempt);
      }
      attempt.phase = "replacement-unknown";
      attempt.createdAt = Date.now();
      pendingReplacements.set(pendingKey, attempt);
      throw replacementSentUnconfirmedFailure(cause);
    }
    if (isDuplicateCloidError(cause)) {
      const found = await findReplacementOrder(
        orders,
        address,
        attempt.cloid,
      ).catch(() => undefined);
      if (found) {
        pendingReplacements.delete(pendingKey);
        return replacementSuccess(attempt);
      }
      attempt.phase = "replacement-unknown";
      attempt.createdAt = Date.now();
      pendingReplacements.set(pendingKey, attempt);
      throw replacementDuplicateFailure(cause);
    }
    attempt.phase = "cancelled";
    pendingReplacements.set(pendingKey, attempt);
    throw replacementWasNotPlacedFailure(cause);
  }
}

async function submitReplacement(
  orders: ReturnType<typeof usePerpsOrders>,
  attempt: ReplacementAttempt,
) {
  const input = replacementOrderInput(attempt);
  const receipt =
    attempt.plan.orderType === 1
      ? await orders.placeStopLimitOrder({
          ...input,
          triggerPrice: attempt.plan.triggerPrice,
        })
      : await orders.placeLimitOrder(input);
  refreshPositions(receipt.blockNumber);
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("paxeer-network:transaction", {
        detail: { blockNumber: receipt.blockNumber },
      }),
    );
  return {
    success: true,
    data: {
      transaction_hash: receipt.transactionHash,
      filled_quantity: "0",
      replaced_quantity: replacementQuantityText(attempt.plan.quantity),
    },
    timestamp: Date.now(),
  };
}

let orderSequence = 0;

export const NATIVE_QUOTE_MAX_AGE_MS = 15_000;
type BoundNativeQuote = {
  plan: ReturnType<typeof planNativeOrder>;
  quote: NativeQuote;
  timestamp: number;
  key: string;
  id: string;
  estimated?: boolean;
  terms?: MarketTerms;
  closeOnly?: boolean;
  closePositionId?: bigint;
};
const quotes = new Map<string, BoundNativeQuote>();
let quoteSequence = 0;
export function nativeOrderKey(order: NativeOrder, leverage: number) {
  const state = getNativeSnapshot();
  return JSON.stringify([
    state.address?.toLowerCase(),
    state.chainId,
    order.symbol,
    order.side?.toUpperCase(),
    order.order_type ?? order.type ?? "MARKET",
    new Decimal(order.order_quantity ?? order.quantity ?? 0).toString(),
    String(order.order_price ?? ""),
    String(order.trigger_price ?? ""),
    leverage,
    Boolean(order.reduce_only),
    order.collateral_token ?? "USDC",
    openToleranceBps(order.slippage),
  ]);
}

function nativePositionBase(position: any): bigint {
  if (position.sizeBase != null) return BigInt(position.sizeBase);
  const sizeUsd = BigInt(position.sizeUsd ?? 0);
  const entryPrice = BigInt(position.entryPrice ?? 0);
  return entryPrice > 0n ? (sizeUsd * WAD) / entryPrice : 0n;
}

function sameNativeLotSize(a: bigint, b: bigint, lotSize?: bigint): boolean {
  if (a === 0n || b === 0n) return false;
  return roundToLot(a, lotSize) === roundToLot(b, lotSize);
}

export function estimateBoundQuote(
  plan: ReturnType<typeof planNativeOrder>,
  collateralAmount: bigint,
  markPrice: bigint,
  toleranceBps: number,
  maintenanceMarginBps: bigint,
  takerBps: number,
  estimatedFunding24h: bigint,
): NativeQuote {
  const entryPrice = toleranceBound(markPrice, plan.isLong, toleranceBps);
  const collateralUsd = collateralAmount * 10n ** 12n;
  const feeUsd =
    (plan.sizeUsd * BigInt(Math.round(takerBps * 100)) + 999_999n) / 1_000_000n;
  const maintenance = (plan.sizeUsd * maintenanceMarginBps) / BPS;
  const remaining = collateralUsd - feeUsd - maintenance;
  const liquidationPrice =
    remaining <= 0n
      ? entryPrice
      : plan.isLong
        ? (entryPrice * (plan.sizeUsd - remaining)) / plan.sizeUsd
        : (entryPrice * (plan.sizeUsd + remaining)) / plan.sizeUsd;
  return {
    entryPrice,
    sizeUsd: plan.sizeUsd,
    collateralUsd,
    leverage: plan.leverage,
    tradingFee: (feeUsd + 10n ** 12n - 1n) / 10n ** 12n,
    tradingFeeUsd: feeUsd,
    priceImpact: BigInt(toleranceBps) * 10n ** 14n,
    liquidationPrice: liquidationPrice > 0n ? liquidationPrice : 0n,
    estimatedFunding24h,
    maintenanceMarginBps,
  };
}

export async function prepareNativeQuote(
  order: NativeOrder,
  markPrice: number,
  leverage: number,
) {
  const key = nativeOrderKey(order, leverage);
  const plan = planNativeOrder(
    order,
    markPrice,
    leverage,
    nativeLotSize(order.symbol),
  );
  const state = getNativeSnapshot();
  const funding = nativeOrderFunding(
    plan,
    state.freeCollateral,
    state.walletBalances.USDC,
    leverage,
    state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
  );
  const quoter = useQuoter();
  let quote: NativeQuote;
  let terms: MarketTerms | undefined;
  let estimated = false;
  let closeOnly = false;
  let closePositionId: bigint | undefined;
  const walletMarket =
    plan.type === "MARKET" &&
    !order.reduce_only &&
    (funding.source === "wallet" || funding.source === "insufficient");
  if (
    plan.type === "MARKET" &&
    !order.reduce_only &&
    funding.source === "split" &&
    state.address
  )
    terms = await freshTerms(plan, state.address, leverage);
  if (
    walletMarket &&
    state.address &&
    !state.positions.some(
      (position) =>
        Number(position.marketId) === Number(plan.marketId) &&
        Boolean(position.isLong) !== plan.isLong &&
        nativePositionBase(position) >= plan.quantityBase,
    )
  ) {
    const [review, market] = await Promise.all([
      freshTerms(plan, state.address, leverage),
      quoter.quoteMarket(plan.marketId),
    ]);
    terms = review;
    quote = estimateBoundQuote(
      { ...plan, sizeUsd: review.sizeUsdAtMark },
      review.funding.requiredAmount,
      review.mark,
      openToleranceBps(order.slippage),
      market.maintenanceMarginBps,
      state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
      market.fundingRate24h,
    );
    quote.entryPrice = review.price;
    estimated = true;
  } else
    try {
      quote = await quoter.quoteOpenPosition({
        ...plan,
        account: state.address ?? undefined,
        collateralAmount: funding.requiredAmount,
      });
    } catch (error) {
      const name = precompileErrorName(error);
      if (
        name !== "PerpsSlippageExceeded" &&
        name !== "PerpsUnknownPosition" &&
        !(terms && name === "PerpsInsufficientMargin")
      )
        throw error;
      if (name === "PerpsSlippageExceeded" && funding.source === "wallet")
        throw traderFacingError(slippageRefusalText(order.slippage), error);
      const opposite =
        name === "PerpsUnknownPosition"
          ? state.positions.find(
              (position) =>
                Number(position.marketId) === Number(plan.marketId) &&
                Boolean(position.isLong) !== plan.isLong &&
                sameNativeLotSize(
                  nativePositionBase(position),
                  plan.quantityBase,
                  nativeLotSize(order.symbol),
                ),
            )
          : undefined;
      if (name === "PerpsUnknownPosition") {
        if (!opposite) throw error;
        terms = undefined;
        closeOnly = true;
        closePositionId = BigInt(opposite.positionId);
      }
      const market = await quoter.quoteMarket(plan.marketId);
      const toleranceBps = openToleranceBps(order.slippage);
      quote = closeOnly
        ? {
            ...estimateBoundQuote(
              plan,
              0n,
              market.markPrice,
              toleranceBps,
              market.maintenanceMarginBps,
              state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
              market.fundingRate24h,
            ),
            collateralUsd: 0n,
            liquidationPrice: 0n,
          }
        : estimateBoundQuote(
            plan,
            funding.requiredAmount,
            market.markPrice,
            toleranceBps,
            market.maintenanceMarginBps,
            state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
            market.fundingRate24h,
          );
      estimated = true;
    }
  if (nativeOrderKey(order, leverage) !== key)
    throw traderFacingError(
      "Your wallet or network changed while requesting the quote. Try again.",
    );
  const result = {
    plan,
    quote,
    timestamp: Date.now(),
    key,
    id: `native-quote-${Date.now()}-${++quoteSequence}`,
    estimated,
    terms,
    closeOnly,
    closePositionId,
  };
  quotes.set(result.id, result);
  // Bound cache, never persist a trade quote between browser sessions.
  for (const [id, value] of quotes)
    if (Date.now() - value.timestamp > NATIVE_QUOTE_MAX_AGE_MS)
      quotes.delete(id);
  return result;
}
export function takeNativeQuote(
  order: NativeOrder,
  leverage: number,
  now = Date.now(),
) {
  const key = nativeOrderKey(order, leverage);
  const bound = order.native_quote_id
    ? quotes.get(order.native_quote_id)
    : undefined;
  if (
    !bound ||
    bound.key !== key ||
    now - bound.timestamp > NATIVE_QUOTE_MAX_AGE_MS
  )
    throw traderFacingError(
      "Wait for a fresh quote matching this order before submitting.",
    );
  quotes.delete(bound.id);
  return bound;
}

/** Tighten an estimated quote after the confirmation window refreshes. */
export function tightenNativeQuote(
  id: string,
  side: string,
  shown: bigint,
  refreshed: bigint,
) {
  const bound = quotes.get(id);
  if (!bound?.estimated) return;
  const isBuy = side.toUpperCase() === "BUY";
  bound.quote = {
    ...bound.quote,
    entryPrice: isBuy
      ? refreshed < shown
        ? refreshed
        : shown
      : refreshed > shown
        ? refreshed
        : shown,
  };
}
