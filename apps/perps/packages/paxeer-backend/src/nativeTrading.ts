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
import { buildGetMarketConfig, type PerpsCall } from "./core/perps/calls";
import { planCloseSize, type CloseSizePlan } from "./core/perps/closeSize";
import { readableCloseFailure } from "./core/perps/closeRefusal";
import { classifyError } from "./core/errors/classify";
import { openToleranceBps } from "./core/perps/openTolerance";
import { highestPerpsFeeTier } from "./core/perps/feeTier";
import {
  readContract,
  writeContract,
  waitForTx,
} from "./hooks/perps/useContract";
import { nativeDeposit } from "./nativeClient";
export { planNativeOrder, type NativeOrder } from "./nativeOrderPlan";

const WAD = 10n ** 18n;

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
  options?: { beforeDeposit?: () => Promise<void> },
) {
  try {
    return await submitNativeOrder(order, options);
  } catch (error) {
    const failure = classifyError(error);
    if (failure.code !== "WALLET_USER_REJECTED") throw error;
    throw Object.assign(new Error(failure.message, { cause: error }), failure);
  }
}

async function submitNativeOrder(
  order: NativeOrder & { slippage?: number },
  options?: { beforeDeposit?: () => Promise<void> },
) {
  const state = getNativeSnapshot();
  const address = getConnectedAddress();
  if (
    !address ||
    !state.address ||
    address.toLowerCase() !== state.address.toLowerCase()
  )
    throw new Error("Connect your Paxeer wallet before trading.");
  if (state.chainId !== paxeerChain.id)
    throw new Error("Switch to Paxeer Mainnet before trading.");
  const nativeSymbol = toNativeSymbol(order.symbol);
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
      throw new Error("Unsupported close execution instructions.");
    if ((order.order_type ?? order.type ?? "MARKET").toUpperCase() !== "MARKET")
      throw new Error("Use native position TP/SL for a conditional close.");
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
    if (candidates.length !== 1)
      throw new Error(
        "Choose the native position to close from the Positions table.",
      );
    const position = candidates[0];
    const quantity = new Decimal(order.order_quantity ?? order.quantity ?? 0);
    if (!quantity.isFinite() || quantity.lte(0))
      throw new Error("Enter a positive close quantity.");
    let plan: CloseSizePlan = { whole: true };
    if (!order.native_close_all) {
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
      plan = planCloseSize({
        sizeBase: details.sizeBase,
        sizeUsdAtMark: details.sizeUsdAtMark,
        lotSize: config.lotSize,
        quantity: parseUnits(quantity.toFixed(18), 18),
      });
    }
    let receipt;
    try {
      receipt = plan.whole
        ? await usePosition().closePosition(BigInt(position.positionId))
        : await usePosition().partialClose(
            BigInt(position.positionId),
            plan.closeSizeUsd,
          );
    } catch (error) {
      throw readableCloseFailure(error);
    }
    if (plan.whole) markPositionLocallyClosed(position.positionId);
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
  const fundingForAccount = () => {
    const current = getNativeSnapshot();
    if (
      getConnectedAddress()?.toLowerCase() !== address.toLowerCase() ||
      current.address?.toLowerCase() !== address.toLowerCase() ||
      current.chainId !== paxeerChain.id
    )
      throw new Error("Wallet or network changed while preparing the order.");
    const funding = nativeOrderFunding(
      planned,
      current.freeCollateral,
      current.walletBalances.USDC,
      leverage,
      current.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
    );
    if (funding.source === "insufficient")
      throw new NativeInsufficientBalanceError();
    return funding;
  };
  let funding = fundingForAccount();
  const slippageBps =
    planned.type === "MARKET" ? openToleranceBps(order.slippage) : undefined;
  const bound =
    planned.type === "MARKET" ? takeNativeQuote(order, leverage) : null;
  const reviewedDeposit = funding.source === "split";
  if (reviewedDeposit) {
    await options?.beforeDeposit?.();
    funding = fundingForAccount();
  }
  if (funding.source === "split") {
    await nativeDeposit({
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
      throw new Error("Wallet or network changed after the deposit.");
  }
  let receipt;
  if (funding.source === "wallet") {
    await ensureAllowance({
      token: planned.collateralToken,
      owner: address,
      spender: PRECOMPILES.perps,
      amount: funding.requiredAmount,
    });
    const tail = [
      planned.sizeUsd,
      planned.leverage,
      planned.collateralToken,
      funding.requiredAmount,
    ] as const;
    const call =
      planned.type === "MARKET"
        ? {
            functionName: "openPosition" as const,
            args: [
              planned.marketId,
              planned.collateralToken,
              funding.requiredAmount,
              planned.leverage,
              planned.isLong,
            ] as const,
          }
        : planned.type === "LIMIT"
          ? {
              functionName: "placeLimitOrder" as const,
              args: [
                planned.marketId,
                planned.isLong,
                planned.limitPrice,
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
      | PerpsCall<"openPosition">
      | PerpsCall<"placeLimitOrder">
      | PerpsCall<"placeStopLimitOrder">;
    receipt = await waitForTx(await writeContract(contractCall));
  } else if (bound) {
    const quote = reviewedDeposit
      ? await useQuoter().quoteOpenPosition({
          ...planned,
          account: address,
          collateralAmount: funding.requiredAmount,
        })
      : bound.quote;
    receipt = await usePosition().openPosition({
      marketId: planned.marketId,
      collateralAmount: planned.collateralAmount,
      leverage: planned.leverage,
      isLong: planned.isLong,
      quote: { entryPrice: quote.entryPrice, sizeUsd: planned.sizeUsd },
      slippageBps,
    });
  } else {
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
    },
    timestamp: Date.now(),
  };
}
export async function cancelNativeOrder(orderId: string) {
  if (!getConnectedAddress())
    throw new Error("Connect your wallet before cancelling an order.");
  if (!/^\d+$/.test(orderId))
    throw new Error("Choose the order to cancel from the Orders table.");
  const receipt = await usePerpsOrders().cancelOrder(BigInt(orderId));
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("paxeer-network:transaction", {
        detail: { kind: "order-cancelled", orderId: String(orderId) },
      }),
    );
  return {
    success: true,
    data: { transaction_hash: receipt.transactionHash },
    timestamp: Date.now(),
  };
}

let orderSequence = 0;

export const NATIVE_QUOTE_MAX_AGE_MS = 15_000;
type BoundNativeQuote = {
  plan: ReturnType<typeof planNativeOrder>;
  quote: import("./hooks/perps/useQuoter").OpenPositionQuote;
  timestamp: number;
  key: string;
  id: string;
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
  ]);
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
  const quote = await useQuoter().quoteOpenPosition({
    ...plan,
    account: state.address ?? undefined,
    collateralAmount: funding.requiredAmount,
  });
  if (nativeOrderKey(order, leverage) !== key)
    throw new Error("Wallet or network changed while requesting the quote.");
  const result = {
    plan,
    quote,
    timestamp: Date.now(),
    key,
    id: `native-quote-${Date.now()}-${++quoteSequence}`,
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
    throw new Error(
      "Wait for a fresh quote matching this order before submitting.",
    );
  quotes.delete(bound.id);
  return bound;
}
