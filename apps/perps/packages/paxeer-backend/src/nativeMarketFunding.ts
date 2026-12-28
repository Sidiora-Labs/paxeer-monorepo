import Decimal from "decimal.js";
import { formatUnits, parseUnits, type Address } from "viem";
import { MARKET_DATA_URL } from "./core/feeds";
import { fetchJsonWithPolicy } from "./core/net/fetch";
import {
  buildGetMarkPriceDetails,
  buildGetMarketConfig,
} from "./core/perps/calls";
import { highestPerpsFeeTier } from "./core/perps/feeTier";
import { traderFacingError } from "./core/perps/traderFacingError";
import { getAllowance } from "./hooks/spot/useSpotApprovals";
import { PRECOMPILES } from "./core/network/precompiles";
import { readContract } from "./hooks/perps/useContract";
import { getNativeSnapshot } from "./runtime";
import { nativeOrderFunding, type planNativeOrder } from "./nativeOrderPlan";

const WAD = 10n ** 18n;
type Plan = ReturnType<typeof planNativeOrder>;

// Invert sizeOrder's integer division. One USD wei less would lose a lot.
export function marketSizes(
  quantityBase: bigint,
  mark: bigint,
  limit: bigint,
  lot: bigint,
) {
  const sizeUsdAtMark = (quantityBase * mark + WAD - 1n) / WAD;
  const sizeUsdAtLimit = (quantityBase * limit + WAD - 1n) / WAD;
  if (
    quantityBase < lot ||
    ((sizeUsdAtLimit * WAD) / limit / lot) * lot !== quantityBase
  )
    throw traderFacingError("Use a whole number of market lots.");
  return { sizeUsdAtMark, sizeUsdAtLimit };
}

export function fixedLimit(
  mark: bigint,
  tick: bigint,
  buy: boolean,
  bps: number,
) {
  if (tick <= 0n || mark <= 0n)
    throw traderFacingError("Wait for the market price step.");
  const unit = tick * 10_000n;
  const raw = mark * (10_000n + BigInt(buy ? bps : -bps));
  const price = ((buy ? raw : raw + unit - 1n) / unit) * tick;
  if (price <= 0n) throw traderFacingError("Wait for a valid price.");
  return price;
}

export async function freshBook(symbol: string) {
  const result = await fetchJsonWithPolicy<{
    success: boolean;
    data: { asks: unknown[]; bids: unknown[] };
  }>(
    MARKET_DATA_URL + "/orderbook/" + encodeURIComponent(symbol) + "?depth=100",
    { cache: "no-store", retries: 0 },
  );
  if (
    !result?.success ||
    !Array.isArray(result.data?.asks) ||
    !Array.isArray(result.data?.bids)
  )
    throw traderFacingError("The order book is unavailable. Check again.");
  return result.data;
}

export function fillableBase(
  book: Awaited<ReturnType<typeof freshBook>>,
  buy: boolean,
  limit: bigint,
  lot: bigint,
) {
  let total = 0n;
  for (const level of buy ? book.asks : book.bids) {
    const row = level as { price: string; size?: string; quantity?: string };
    const price = new Decimal(Array.isArray(level) ? level[0] : row.price);
    const size = new Decimal(
      Array.isArray(level) ? level[1] : (row.size ?? row.quantity ?? ""),
    );
    if (!price.isFinite() || !size.isFinite() || !price.gt(0) || !size.gt(0))
      throw traderFacingError("Wait for a valid order book.");
    if (
      buy
        ? price.lte(formatUnits(limit, 18))
        : price.gte(formatUnits(limit, 18))
    )
      total += parseUnits(size.toFixed(18, Decimal.ROUND_DOWN), 18);
  }
  return (total / lot) * lot;
}

export async function freshTerms(
  plan: Plan,
  account: Address,
  leverage: number,
  agreedPrice?: bigint,
) {
  const [markDetails, config, book, allowance] = await Promise.all([
    readContract(buildGetMarkPriceDetails(plan.marketId)) as Promise<
      readonly [bigint, bigint, bigint, boolean]
    >,
    readContract(buildGetMarketConfig(plan.marketId)) as Promise<{
      tickSize: bigint;
      lotSize: bigint;
    }>,
    freshBook(plan.symbol),
    getAllowance({
      owner: account,
      token: plan.collateralToken,
      spender: PRECOMPILES.perps,
    }),
  ]);
  const [mark, , , fresh] = markDetails;
  if (!fresh || !config.tickSize || !config.lotSize)
    throw traderFacingError("Wait for a fresh market price.");
  const price = fixedLimit(
    mark,
    config.tickSize,
    plan.isLong,
    plan.slippageBps!,
  );
  const limit = agreedPrice ?? price;
  if (limit <= 0n || limit % config.tickSize !== 0n)
    throw traderFacingError("The price step changed. Review the order again.");
  const sizes = marketSizes(plan.quantityBase, mark, limit, config.lotSize);
  const fillable = fillableBase(book, plan.isLong, limit, config.lotSize);
  const state = getNativeSnapshot();
  const funding = nativeOrderFunding(
    {
      ...plan,
      requestedSizeUsd: sizes.sizeUsdAtMark,
      sizeUsdAtLimit: sizes.sizeUsdAtLimit,
    },
    state.freeCollateral,
    state.walletBalances.USDC,
    leverage,
    state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
  );
  return {
    funding,
    price: limit,
    mark,
    ...sizes,
    lotSize: config.lotSize,
    fillable,
    allowance,
  };
}

export type MarketTerms = Awaited<ReturnType<typeof freshTerms>>;

export function checkBook(terms: MarketTerms, plan: Plan) {
  if (terms.fillable >= plan.quantityBase) return;
  throw Object.assign(
    traderFacingError(
      terms.fillable
        ? "Only " +
            formatUnits(terms.fillable, 18) +
            " " +
            plan.symbol +
            " is available at this price. Review that size."
        : "No matching orders are available at this price. Try again later.",
    ),
    { fillable: formatUnits(terms.fillable, 18) },
  );
}
