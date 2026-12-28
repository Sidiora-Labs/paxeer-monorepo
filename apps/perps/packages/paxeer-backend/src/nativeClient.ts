import { paxeerChain } from "./core/chain";
import type { FundingPayment } from "./types/perps";
import { formatUnits, parseUnits } from "viem";
import {
  nativeSymbols,
  nativeMarketRows,
  nativeChains,
  nativeTokens,
  nativeFormLeverage,
  toNativeSymbol,
} from "./nativeMetadata";
import { getNativeSnapshot, updateNativeSnapshot } from "./runtime";
import { assertAvailable } from "./region";
import {
  executeNativeOrder,
  cancelNativeOrder,
  cancelNativeTpSlRows,
  replaceNativeLimitOrder,
  type NativeOrderSubmissionOptions,
} from "./nativeTrading";
import { COLLATERAL_TOKENS, PERPS_MARKETS } from "./core/perps/config";
import { highestPerpsFeeTier } from "./core/perps/feeTier";
import {
  positionBaseQuantity,
  positionMarginRate,
  rowFundingFee,
} from "./core/perps/positionDetails";
import {
  indexTimeMs,
  orderQuantities,
  triggerIdFields,
  orderListVariables,
  orderWindowVariables,
  readOrderWindows,
} from "./core/perps/indexRows";
import { collateralHoldingRows } from "./core/perps/holdingRows";
import { traderFacingError } from "./core/perps/traderFacingError";
import {
  subgraphQuery,
  CLOSED_POSITIONS_QUERY,
  LIQUIDATIONS_QUERY,
  ORDERS_QUERY,
  TRADES_QUERY,
  VAULT_EVENTS_QUERY,
  FUNDING_PAYMENTS_QUERY,
} from "./hooks/perps/useSubgraph";
import { candleFeedUrl, MARKET_DATA_URL } from "./core/feeds";
import { fetchJsonWithPolicy } from "./core/net/fetch";
import { fillDailyStatistics } from "./dailyStatistics";
import { errorMessageForDisplay } from "./core/errors/classify";
import {
  getVaultAddress,
  getBalance,
  getLockedBalance,
  getWalletBalance,
  createVault,
  deposit,
  withdraw,
} from "./hooks/perps/useVault";
import { readChainOpenOrders } from "./core/perps/chainLists";
import { getEndpointClients } from "./core/viem/clients";
type ChainOrderCacheEntry = {
  rows: any[];
  loaded?: boolean;
  generation: number;
  requiredBlock?: bigint;
  readAt?: number;
  /** The read now running for this generation; every table asks at the same moment. */
  reading?: {
    generation: number;
    rows: ReturnType<typeof readChainOpenOrders>;
  };
};
const chainOrderCache = new Map<string, ChainOrderCacheEntry>();
const ZERO = "0x0000000000000000000000000000000000000000";

export function preserveKnownReduceOnlyRows(
  previous: readonly any[],
  next: readonly any[],
) {
  const known = new Map(
    previous
      .filter((row) => row?.reduce_only === true && row?.order_id != null)
      .map((row) => [String(row.order_id), true]),
  );
  const merged = next.map((row) =>
    row?.order_id != null &&
    row?.reduce_only === undefined &&
    known.has(String(row.order_id))
      ? { ...row, reduce_only: true }
      : row,
  );
  for (const key of Object.keys(next)) {
    if (!/^\d+$/.test(key)) (merged as any)[key] = (next as any)[key];
  }
  return merged;
}

function blockNumberFromEvent(event: Event): bigint | undefined {
  const value = (event as CustomEvent<{ blockNumber?: unknown }>).detail
    ?.blockNumber;
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
}

function invalidateChainOrderCache(event: Event) {
  const address = getNativeSnapshot().address?.toLowerCase();
  if (!address) return;
  const entry = chainOrderCache.get(address) ?? {
    rows: [],
    generation: 0,
  };
  entry.generation += 1;
  entry.readAt = 0;
  const blockNumber = blockNumberFromEvent(event);
  if (
    blockNumber !== undefined &&
    (entry.requiredBlock === undefined || blockNumber > entry.requiredBlock)
  )
    entry.requiredBlock = blockNumber;
  chainOrderCache.set(address, entry);
}

if (typeof window !== "undefined")
  window.addEventListener(
    "paxeer-network:transaction",
    invalidateChainOrderCache,
  );

const STALE_ORDERS_RETRY_MS = 750;
const staleOrdersPause = () =>
  new Promise((resolve) => setTimeout(resolve, STALE_ORDERS_RETRY_MS));

async function readCachedChainOrders(address: `0x${string}`) {
  const key = address.toLowerCase();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const entry = chainOrderCache.get(key) ?? { rows: [], generation: 0 };
    chainOrderCache.set(key, entry);
    if (entry.readAt && Date.now() - entry.readAt < 5_000) return entry.rows;
    const generation = entry.generation;
    let rows: Awaited<ReturnType<typeof readChainOpenOrders>>;
    if (entry.reading?.generation !== generation)
      entry.reading = {
        generation,
        rows: readChainOpenOrders(address, undefined, {
          requiredBlock: entry.requiredBlock,
          previous: entry.loaded ? entry.rows : undefined,
          endpoints: () => getEndpointClients(),
        }),
      };
    const reading = entry.reading;
    try {
      rows = await reading.rows;
    } catch (cause) {
      if (entry.loaded && attempt < 2) {
        await staleOrdersPause();
        continue;
      }
      // A list that was read once stays, also an empty one; the next poll asks again.
      if (entry.loaded) return entry.rows;
      throw cause;
    } finally {
      if (entry.reading === reading) entry.reading = undefined;
    }
    const current = chainOrderCache.get(key);
    if (!current || current.generation !== generation) continue;
    current.rows = preserveKnownReduceOnlyRows(current.rows, rows);
    current.loaded = true;
    // A list from before the last transaction is shown but never counts as read.
    current.readAt = rows.stale ? 0 : Date.now();
    if (
      rows.blockNumber !== undefined &&
      (current.requiredBlock === undefined ||
        rows.blockNumber > current.requiredBlock)
    )
      current.requiredBlock = rows.blockNumber;
    chainOrderCache.set(key, current);
    if (rows.stale && attempt < 2) {
      await staleOrdersPause();
      continue;
    }
    return rows;
  }
  const entry = chainOrderCache.get(key);
  if (entry?.loaded) return entry.rows;
  throw new Error("Open orders changed while they were being read");
}

async function mergeIndexedOrderTimes(address: string, rows: any[]) {
  if (rows.length === 0) return rows;
  try {
    const result = await readOrderWindows(async (window) => {
      const batch = await subgraphQuery<{ orders: any[] }>(
        ORDERS_QUERY,
        orderWindowVariables(
          orderListVariables(address.toLowerCase(), "INCOMPLETE"),
          window,
          undefined,
        ),
      );
      return batch.orders;
    });
    const indexed = new Map(
      result.rows.map((row) => [String(row.orderId), row]),
    );
    return rows.map((row) => {
      const indexedRow = indexed.get(String(row.order_id));
      return {
        ...row,
        created_time: row.created_time ?? indexTimeMs(indexedRow?.placedAt),
        updated_time:
          row.updated_time ??
          indexTimeMs(indexedRow?.resolvedAt ?? indexedRow?.placedAt),
      };
    });
  } catch {
    return rows;
  }
}
export class NativeCapabilityError extends Error {
  constructor(path: string) {
    super(
      `This operation is not available from the configured Paxeer service: ${path}`,
    );
    this.name = "NativeCapabilityError";
  }
}
export function nativePositionRows() {
  const snapshot = getNativeSnapshot();
  const priceOrUndefined = (value: unknown) => {
    if (value === undefined || value === null) return undefined;
    try {
      const raw = BigInt(value as string | bigint);
      return raw > 0n ? Number(formatUnits(raw, 18)) : undefined;
    } catch {
      return undefined;
    }
  };
  const rows = snapshot.positions.map((position) => {
    const market = PERPS_MARKETS.find(
      (row) => row.marketId === Number(position.marketId),
    );
    const info = nativeSymbols().find(
      (row) => toNativeSymbol(row.symbol) === market?.symbol,
    );
    const size = Number(formatUnits(BigInt(position.sizeUsd), 18));
    const entry = Number(formatUnits(BigInt(position.entryPrice), 18));
    const collateral = Number(formatUnits(BigInt(position.collateralUsd), 18));
    const marketRow = snapshot.markets.find(
      (row) => row.symbol === toNativeSymbol(info?.symbol ?? ""),
    );
    const mark = marketRow?.mark_price;
    const index = marketRow?.index_price;
    const quantity = positionBaseQuantity(
      position.sizeBase,
      size,
      entry,
      position.isLong,
    );
    const leverage = Number(formatUnits(BigInt(position.leverage), 18));
    const rate = positionMarginRate(leverage, collateral, size);
    const roi = (pnl: number) =>
      Number.isFinite(pnl) &&
      pnl !== 0 &&
      Number.isFinite(quantity) &&
      quantity !== 0 &&
      Number.isFinite(entry) &&
      entry !== 0 &&
      rate > 0
        ? pnl / (Math.abs(quantity) * entry * rate)
        : 0;
    const pnl =
      Number.isFinite(mark) && mark > 0 ? quantity * (mark - entry) : undefined;
    const indexPnl =
      Number.isFinite(index) && index > 0 ? quantity * (index - entry) : 0;
    return {
      ...position,
      positionId: position.positionId,
      symbol: info?.symbol,
      position_id: position.positionId,
      full_tp_sl: {
        tp_trigger_price: priceOrUndefined(position.takeProfitPrice),
        sl_trigger_price: priceOrUndefined(position.stopLossPrice),
      },
      position_qty: quantity,
      average_open_price: entry,
      mark_price: mark,
      notional:
        Number.isFinite(mark) && mark > 0
          ? Math.abs(quantity * mark)
          : undefined,
      unrealized_pnl: pnl,
      unrealized_pnl_ROI: pnl === undefined ? undefined : roi(pnl),
      unrealized_pnl_index: indexPnl,
      unrealized_pnl_ROI_index: roi(indexPnl),
      unsettled_pnl: mark > 0 ? quantity * (mark - entry) : undefined,
      est_liq_price:
        position.liquidationPrice !== undefined
          ? Number(formatUnits(BigInt(position.liquidationPrice), 18))
          : undefined,
      accrued_funding_fee: rowFundingFee(
        position.fundingOwedUsd === undefined
          ? undefined
          : Number(formatUnits(BigInt(position.fundingOwedUsd), 18)),
      ),
      cost_position: size,
      imr: rate > 0 ? rate : undefined,
      mmr: undefined,
      pending_long_qty: 0,
      pending_short_qty: 0,
      leverage: Number(formatUnits(BigInt(position.leverage), 18)),
      margin_mode: "CROSS",
      margin: collateral,
      timestamp: indexTimeMs(position.openedAt) ?? 0,
      updated_time: indexTimeMs(position.openedAt) ?? 0,
    };
  });
  const totalNotional = rows.reduce(
    (sum, row) =>
      sum +
      (typeof row.notional === "number" && Number.isFinite(row.notional)
        ? row.notional
        : 0),
    0,
  );
  return rows.map((row) => ({
    ...row,
    mm:
      snapshot.maintenanceMarginUsd !== null &&
      Number.isFinite(snapshot.maintenanceMarginUsd) &&
      row.notional !== undefined &&
      Number.isFinite(row.notional) &&
      totalNotional > 0
        ? (snapshot.maintenanceMarginUsd * row.notional) / totalNotional
        : null,
  }));
}
export function nativePositionTotals(
  rows: readonly {
    notional?: unknown;
    unrealized_pnl?: unknown;
    unrealized_pnl_index?: unknown;
  }[],
  totalValue: number | null,
) {
  let notional = 0;
  let pnl = 0;
  let indexPnl = 0;
  for (const row of rows) {
    if (typeof row.notional === "number" && Number.isFinite(row.notional))
      notional += row.notional;
    if (
      typeof row.unrealized_pnl === "number" &&
      Number.isFinite(row.unrealized_pnl)
    )
      pnl += row.unrealized_pnl;
    if (
      typeof row.unrealized_pnl_index === "number" &&
      Number.isFinite(row.unrealized_pnl_index)
    )
      indexPnl += row.unrealized_pnl_index;
  }
  const roi = (result: number) =>
    totalValue !== null &&
    Number.isFinite(totalValue) &&
    totalValue !== 0 &&
    totalValue - result !== 0
      ? result / (totalValue - result)
      : 0;
  return {
    notional,
    unrealPnL: pnl,
    total_unreal_pnl: pnl,
    total_unreal_pnl_index: indexPnl,
    unrealPnlROI: roi(pnl),
    unrealPnlROI_index: roi(indexPnl),
  };
}
let holdingRows: ReturnType<typeof collateralHoldingRows> = [];
export function nativeHoldingRows() {
  holdingRows = collateralHoldingRows(
    getNativeSnapshot().totalVaultUsd,
    holdingRows,
  );
  return holdingRows;
}
export function nativeAccountInfo() {
  const state = getNativeSnapshot();
  return {
    account_id: state.address,
    address: state.address,
    max_leverage: 1000,
    account_mode: "FUTURES",
    margin_mode: state.marginMode,
    imr_factor: Object.fromEntries(
      nativeSymbols().map((symbol) => [symbol.symbol, symbol.imr_factor]),
    ),
    account_group: "PAXEER",
    futures_taker_fee_rate:
      state.feeTier?.takerBps ?? highestPerpsFeeTier.takerBps,
    futures_maker_fee_rate:
      state.feeTier?.makerBps ?? highestPerpsFeeTier.makerBps,
    taker_fee_rate: 0,
    maker_fee_rate: 0,
  };
}

const TRIGGER_ORDER_TYPES = [
  "TAKE_PROFIT",
  "STOP_LOSS",
  "STOP_LIMIT",
  "TRAILING_STOP",
];

/** The lists and Cancel all share this rule, so both name the same orders. */
export function orderBelongsToList(
  type: string,
  algo: boolean,
  algoType: string | null,
) {
  if (TRIGGER_ORDER_TYPES.includes(type) !== algo) return false;
  if (algoType === "STOP")
    return (
      type.includes("STOP") && !["STOP_LOSS", "TAKE_PROFIT"].includes(type)
    );
  if (algoType === "TRAILING_STOP") return type.includes("TRAILING");
  if (algoType === "POSITIONAL_TP_SL")
    return type === "TAKE_PROFIT" || type === "STOP_LOSS";
  if (algoType === "TP_SL") return ["TAKE_PROFIT", "STOP_LOSS"].includes(type);
  return true;
}

export async function cancelNativeOrdersSequentially(
  orderIds: readonly string[],
  cancel: (orderId: string) => Promise<unknown> = cancelNativeOrder,
  labels: readonly string[] = [],
) {
  const cancelled: unknown[] = [];
  const failed: { orderId: string; cause: unknown }[] = [];
  for (const orderId of orderIds) {
    try {
      cancelled.push(await cancel(orderId));
    } catch (cause) {
      failed.push({ orderId, cause });
    }
  }
  if (failed.length) {
    const first = failed[0];
    throw Object.assign(
      traderFacingError(
        `${cancelled.length} of ${orderIds.length} orders cancelled. ${failed.length} still open. ${labels[orderIds.indexOf(first.orderId)] ?? first.orderId}: ${errorMessageForDisplay(first.cause)}`,
      ),
      {
        cancelled,
        failedOrderId: first.orderId,
        failedOrderIds: failed.map(({ orderId }) => orderId),
      },
    );
  }
  return cancelled;
}
function historyAmount(raw: string | null) {
  return raw == null ? undefined : Number(formatUnits(BigInt(raw), 18));
}

export async function nativeRequest(
  url: string,
  init: RequestInit & { nativeOptions?: NativeOrderSubmissionOptions } = {},
): Promise<any> {
  const location = new URL(url, "http://paxeer-network.native");
  const path = location.pathname;
  const state = getNativeSnapshot();
  const method = (init.method ?? "GET").toUpperCase();
  const body =
    typeof init.body === "string" && init.body ? JSON.parse(init.body) : {};
  const success = (data: any) => ({
    success: true,
    data,
    timestamp: Date.now(),
  });
  if (method !== "GET") {
    if (/\/algo\/order$/.test(path) && method !== "DELETE")
      throw new NativeCapabilityError(path);
    if (/\/(?:batch-order|batch_order)$/.test(path)) {
      const orders = body.orders ?? body;
      const result: Awaited<ReturnType<typeof executeNativeOrder>>[] = [];
      if (!Array.isArray(orders)) throw new Error("Orders must be a list.");
      for (const order of orders)
        assertAvailable(order?.reduce_only === true ? "reduce" : "open");
      for (const [index, order] of orders.entries()) {
        try {
          result.push(await executeNativeOrder(order));
        } catch (cause) {
          const label = (item: any, i: number) =>
            `#${i + 1} (${item?.symbol ?? "unknown"} ${item?.side ?? ""})`;
          const placed = orders.slice(0, index).map(label);
          const unattempted = orders.slice(index + 1);
          const summary = [
            placed.length
              ? `Placed ${placed.join(", ")}.`
              : "No orders confirmed.",
            `#${index + 1} failed (${order?.symbol ?? "unknown"}).`,
          ];
          if (unattempted.length) {
            const skipped = unattempted.map((_, i) => `#${index + 2 + i}`);
            summary.push(`${skipped.join(", ")} not attempted.`);
          }
          summary.push(cause instanceof Error ? cause.message : String(cause));
          throw Object.assign(new Error(summary.join(" "), { cause }), {
            placed: result,
            failedIndex: index,
            unattempted,
          });
        }
      }
      return success({ rows: result });
    }
    if (/\/order$/.test(path) && method === "DELETE")
      return cancelNativeOrder(
        String(
          location.searchParams.get("order_id") ??
            location.searchParams.get("algo_order_id") ??
            body.order_id ??
            body.algo_order_id,
        ),
      );
    if (/\/(?:algo\/)?orders$/.test(path) && method === "DELETE") {
      const query = new URLSearchParams(location.searchParams);
      query.set("status", "INCOMPLETE");
      const algoType =
        query
          .getAll("algo_type")
          .flatMap((value) => value.split(","))
          .map((value) => value.trim())
          .filter(Boolean)
          .join(",") || null;
      // Read every filtered page before asking the wallet to cancel anything.
      const pageSize = Math.max(100, Number(query.get("size") ?? 100));
      query.set("size", String(pageSize));
      const rows: any[] = [];
      for (let page = 1; ; page++) {
        query.set("page", String(page));
        const listed = await nativeRequest(
          `${location.origin}${location.pathname}?${query}`,
          { method: "GET" },
        );
        const pageRows = listed.data?.rows ?? [];
        rows.push(...pageRows);
        if (pageRows.length < pageSize) break;
      }
      const labels = rows.map(
        (row: any) =>
          `${row.symbol ?? "unknown"} ${String(row.side ?? "").toLowerCase()} ${row.order_quantity ?? row.quantity ?? ""} at ${row.order_price ?? row.price ?? ""}`,
      );
      const algoTypes = algoType
        ?.split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      if (
        path.includes("/algo/") &&
        algoTypes?.some((value) => value === "POSITIONAL_TP_SL")
      ) {
        const cancelled = await cancelNativeTpSlRows(rows);
        return success({ rows: cancelled });
      }
      const cancelled = await cancelNativeOrdersSequentially(
        rows.map((row: any) => String(row.order_id ?? row.algo_order_id ?? "")),
        cancelNativeOrder,
        labels,
      );
      return success({ rows: cancelled });
    }
    if (/\/order$/.test(path) && method === "POST")
      return executeNativeOrder(body, init.nativeOptions);
    if (/\/order$/.test(path) && method === "PUT")
      return replaceNativeLimitOrder(
        String(body.order_id ?? location.searchParams.get("order_id") ?? ""),
        {
          quantity: body.order_quantity ?? body.quantity,
          price: body.order_price ?? body.price,
          triggerPrice: body.trigger_price,
        },
      );
    if (/\/leverage$/.test(path)) {
      const symbol = body.symbol;
      const value = Number(body.leverage);
      if (!symbol || !Number.isFinite(value) || value < 1)
        throw traderFacingError("Choose a leverage of at least 1x.");
      updateNativeSnapshot({
        leverage: { ...state.leverage, [symbol]: value },
      });
      return success({ leverage: value });
    }
    throw new NativeCapabilityError(`${method} ${path}`);
  }
  // Native accounts share collateral across positions.
  if (path.endsWith("/public/feature_flags"))
    return success([
      { key: "isolated-margin", description: "Cross margin only" },
    ]);
  if (path.endsWith("/feature_flags")) return success([]);
  if (path.endsWith("/public/info")) return success({ rows: nativeSymbols() });
  if (/\/public\/futures(?:\/[^/]+)?$/.test(path)) {
    const rows = nativeMarketRows();
    const symbol = path.split("/futures/")[1];
    return success(
      symbol ? rows.find((row) => row.symbol === symbol) : { rows },
    );
  }
  if (path.endsWith("/public/token")) return success({ rows: nativeTokens() });
  if (path.endsWith("/public/chain_info"))
    return success({ rows: nativeChains() });
  if (path.endsWith("/public/system_info")) return success({});
  if (path.includes("/public/funding_rate")) {
    const rows = nativeMarketRows()
      .filter((row) => Number.isFinite(row.est_funding_rate))
      .map((row) => ({
        symbol: row.symbol,
        est_funding_rate: row.est_funding_rate,
        last_funding_rate: row.last_funding_rate,
        next_funding_time: row.next_funding_time,
      }));
    const symbol = path.split("/funding_rate/")[1];
    return success(
      symbol ? (rows.find((row) => row.symbol === symbol) ?? {}) : { rows },
    );
  }
  if (path.endsWith("/public/rwa/symbols"))
    return success({ rows: nativeSymbols().filter((row) => row.is_rwa) });
  if (path.includes("/public/orderbook/")) {
    const symbol = toNativeSymbol(path.split("/").at(-1)!);
    const result = await fetchJsonWithPolicy<any>(
      `${MARKET_DATA_URL}/orderbook/${symbol}?depth=100`,
    );
    if (!result.success || !result.data)
      throw traderFacingError("The order book is unavailable right now.");
    return success({ ...result.data, symbol: `PERP_${symbol}_USDC` });
  }
  if (path.endsWith("/public/kline")) {
    const symbol = toNativeSymbol(location.searchParams.get("symbol") ?? "ETH");
    const interval =
      location.searchParams.get("type")?.replace(/^kline_/, "") ?? "15m";
    const resolution =
      (
        {
          "1m": "1",
          "3m": "3",
          "5m": "5",
          "15m": "15",
          "30m": "30",
          "1h": "60",
          "4h": "240",
          "1d": "1D",
          "1w": "1W",
        } as Record<string, string>
      )[interval] ?? "15";
    const end = Math.floor(Date.now() / 1000);
    const query = new URLSearchParams({
      resolution,
      from: String(end - 7 * 86400),
      to: String(end),
    });
    const result = await fetchJsonWithPolicy<any>(
      candleFeedUrl("history", symbol, query),
    );
    if (result.s !== "ok" || !Array.isArray(result.t))
      throw traderFacingError("Price history is unavailable right now.");
    return success({
      rows: result.t.map((time: number, index: number) => ({
        start_timestamp: time * 1000,
        end_timestamp: time * 1000,
        open: result.o[index],
        high: result.h[index],
        low: result.l[index],
        close: result.c[index],
        volume: result.v?.[index] ?? 0,
      })),
    });
  }
  if (!state.address && !path.includes("/public/"))
    throw traderFacingError("Connect your wallet to view account data.");
  if (/\/(?:client\/info|client\/account|account)$/.test(path))
    return success(nativeAccountInfo());
  if (path.endsWith("/positions"))
    return success({ rows: nativePositionRows() });
  if (path.endsWith("/client/holding")) {
    return success({
      holding: await Promise.all(
        Object.values(COLLATERAL_TOKENS).map(async (token) => {
          const vault = await getVaultAddress(state.address!);
          const amount =
            vault === ZERO ? 0n : await getBalance(vault, token.address);
          const locked =
            vault === ZERO ? 0n : await getLockedBalance(vault, token.address);
          return {
            token: token.symbol,
            holding: Number(formatUnits(amount, token.decimals)),
            frozen: Number(formatUnits(locked, token.decimals)),
            pending_short: 0,
            updated_time: Date.now(),
          };
        }),
      ),
    });
  }
  if (path.endsWith("/client/margin_modes"))
    return success(
      state.marginMode
        ? nativeSymbols().map((row) => ({
            symbol: row.symbol,
            default_margin_mode: state.marginMode,
          }))
        : [],
    );
  if (path.endsWith("/client/leverages"))
    return success(
      Object.entries(state.leverage).map(([symbol, leverage]) => ({
        symbol,
        leverage,
        margin_mode: "CROSS",
      })),
    );
  if (/\/(?:algo\/)?orders$/.test(path)) {
    const wantedSymbol = location.searchParams.get("symbol");
    const wantedInfo = nativeSymbols().find(
      (info) => info.symbol === wantedSymbol,
    );
    const marketId = wantedInfo
      ? PERPS_MARKETS.find(
          (market) => market.symbol === toNativeSymbol(wantedInfo.symbol),
        )?.marketId
      : undefined;
    const side = location.searchParams.get("side");
    const algoType =
      location.searchParams
        .getAll("algo_type")
        .flatMap((value) => value.split(","))
        .map((value) => value.trim())
        .filter(Boolean)
        .join(",") || null;
    const start = location.searchParams.get("start_t");
    const end = location.searchParams.get("end_t");
    const requestedStatus = location.searchParams.get("status");
    if (requestedStatus === "INCOMPLETE" && state.address) {
      let chainRows: any[];
      try {
        chainRows = await readCachedChainOrders(state.address);
      } catch (error) {
        const cached = chainOrderCache.get(state.address.toLowerCase());
        if (!cached || cached.rows.length === 0) throw error;
        chainRows = cached.rows;
      }
      // Do not let a slow response for the previous wallet cross an account
      // switch and populate the newly selected trader's list.
      if (
        getNativeSnapshot().address?.toLowerCase() !==
        state.address.toLowerCase()
      )
        throw new Error("Account changed while open orders were being read");
      chainRows = await mergeIndexedOrderTimes(state.address, chainRows);
      if (
        getNativeSnapshot().address?.toLowerCase() !==
        state.address.toLowerCase()
      )
        throw new Error("Account changed while open orders were being read");
      const algo = path.includes("/algo/");
      const requestedAlgoTypes = algoType
        ?.split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const filtered = chainRows.filter((row) => {
        if (wantedSymbol && row.symbol !== wantedSymbol) return false;
        if (side && row.side !== side) return false;
        return requestedAlgoTypes?.length
          ? requestedAlgoTypes.some((value) =>
              orderBelongsToList(row.type, algo, value),
            )
          : orderBelongsToList(row.type, algo, null);
      });
      const size = Math.max(1, Number(location.searchParams.get("size") ?? 50));
      const page = Math.max(1, Number(location.searchParams.get("page") ?? 1));
      return success({
        rows: filtered.slice((page - 1) * size, page * size),
        meta: {
          current_page: page,
          records_per_page: size,
          total: filtered.length,
        },
      });
    }
    const wanted = requestedStatus;
    const result = await readOrderWindows(async (window) => {
      const batch = await subgraphQuery<{ orders: any[] }>(
        ORDERS_QUERY,
        orderWindowVariables(
          orderListVariables(state.address!.toLowerCase(), wanted),
          window,
          marketId,
        ),
      );
      return batch.orders;
    });
    const rows = result.rows
      .map((row) => {
        const symbol = nativeSymbols().find(
          (info) =>
            toNativeSymbol(info.symbol) ===
            PERPS_MARKETS.find((m) => m.marketId === Number(row.marketId))
              ?.symbol,
        )?.symbol;
        const triggerPrice = BigInt(row.triggerPrice);
        const executionPrice =
          row.executionPrice !== null && row.executionPrice !== undefined
            ? BigInt(row.executionPrice)
            : undefined;
        const type = String(row.orderTypeName)
          .replace(/([a-z])([A-Z])/g, "$1_$2")
          .replace(/ /g, "_")
          .toUpperCase();
        const limitPrice =
          row.limitPrice !== null && row.limitPrice !== undefined
            ? Number(formatUnits(BigInt(row.limitPrice), 18))
            : undefined;
        const quantityPrice =
          (type === "LIMIT" || type === "STOP_LIMIT") &&
          row.limitPrice !== null &&
          row.limitPrice !== undefined
            ? BigInt(row.limitPrice)
            : triggerPrice;
        const price =
          (type === "LIMIT" || type === "STOP_LIMIT") &&
          limitPrice !== undefined
            ? limitPrice
            : Number(formatUnits(triggerPrice, 18));
        const rawStatus = String(row.status).toUpperCase();
        const normalizedStatus =
          rawStatus === "PENDING" || rawStatus === "ACTIVE"
            ? "NEW"
            : rawStatus === "EXECUTED"
              ? "FILLED"
              : rawStatus === "CANCELED"
                ? "CANCELLED"
                : rawStatus === "FAILED"
                  ? "REJECTED"
                  : rawStatus;
        const remainingSize =
          row.remainingSize !== null && row.remainingSize !== undefined
            ? BigInt(row.remainingSize)
            : undefined;
        const filledBase =
          row.filledBase !== null && row.filledBase !== undefined
            ? BigInt(row.filledBase)
            : undefined;
        const sizeUsd = BigInt(row.sizeUsd);
        const hasFill =
          filledBase !== undefined
            ? filledBase > 0n
            : remainingSize !== undefined && remainingSize < sizeUsd;
        const status =
          normalizedStatus === "NEW" && hasFill
            ? "PARTIAL_FILLED"
            : normalizedStatus;
        const { quantity, executed } = orderQuantities({
          sizeUsd,
          triggerPrice: quantityPrice,
          remainingSize,
          filledBase,
          orderType: Number(row.orderType),
          filled: status === "FILLED",
        });
        return {
          ...row,
          symbol,
          order_id: row.orderId,
          ...triggerIdFields(type, row.orderId),
          order_type: type,
          type,
          side: row.isLong ? "BUY" : "SELL",
          order_price: price,
          price,
          order_quantity: quantity,
          quantity,
          native_remaining_quantity: true,
          ...(remainingSize !== undefined || filledBase !== undefined
            ? { total_executed_quantity: executed }
            : {}),
          average_executed_price:
            executionPrice !== undefined && executionPrice > 0n
              ? Number(formatUnits(executionPrice, 18))
              : null,
          reduce_only:
            row.reduceOnly === null || row.reduceOnly === undefined
              ? null
              : Boolean(row.reduceOnly),
          created_time: indexTimeMs(row.placedAt),
          updated_time:
            indexTimeMs(row.resolvedAt) ?? indexTimeMs(row.placedAt),
          status,
        };
      })
      .filter(
        (row) =>
          (!wantedSymbol || row.symbol === wantedSymbol) &&
          (!side || row.side === side) &&
          (!start ||
            (row.created_time !== undefined &&
              row.created_time >= Number(start))) &&
          (!end ||
            (row.created_time !== undefined &&
              row.created_time <= Number(end))) &&
          (!wanted ||
            wanted === "ALL" ||
            (wanted === "INCOMPLETE"
              ? ["NEW", "PARTIAL_FILLED"].includes(row.status)
              : row.status === wanted)),
      );
    const algo = path.includes("/algo/");
    const typed = rows.filter((row) =>
      orderBelongsToList(row.type, algo, algoType),
    );
    const size = Math.max(1, Number(location.searchParams.get("size") ?? 50));
    const page = Math.max(1, Number(location.searchParams.get("page") ?? 1));
    return success({
      rows: typed.slice((page - 1) * size, page * size),
      meta: {
        current_page: page,
        records_per_page: size,
        total: typed.length,
        ...(result.atBound ? { cut_at_window_bound: true } : {}),
      },
    });
  }
  if (/\/(?:trades|client\/trades)$/.test(path)) {
    const result = await subgraphQuery<{ trades: any[] }>(TRADES_QUERY, {
      userAddress: state.address!.toLowerCase(),
      limit: 100,
      offset: 0,
    });
    return success({
      rows: result.trades.map((row) => ({
        ...row,
        id: row.id,
        transaction_hash: row.txHash,
        realized_pnl: Number(formatUnits(BigInt(row.realizedPnl ?? 0), 18)),
        fee: Number(formatUnits(BigInt(row.feeUsd ?? 0), 18)),
        executed_price: Number(formatUnits(BigInt(row.price), 18)),
        created_time: indexTimeMs(row.blockTimestamp),
      })),
    });
  }
  if (path.endsWith("/position_history")) {
    const symbol = location.searchParams.get("symbol");
    const symbols = nativeSymbols();
    const rows = [];
    const limit = 500;
    for (let offset = 0; offset < 1000; offset += limit) {
      const { positions } = await subgraphQuery<{
        positions: {
          positionId: string;
          marketId: number;
          isLong: boolean;
          entryPrice: string;
          exitPrice: string | null;
          leverage: string;
          realizedPnl: string | null;
          openedAt: string;
          closedAt: string;
        }[];
      }>(CLOSED_POSITIONS_QUERY, {
        userAddress: state.address!.toLowerCase(),
        limit,
        offset,
      });
      for (const position of positions) {
        const info = symbols.find(
          (item) => item.marketId === position.marketId,
        );
        if (!info || (symbol && info.symbol !== symbol)) continue;
        const open = indexTimeMs(position.openedAt);
        const close = indexTimeMs(position.closedAt);
        if (open === undefined || close === undefined) continue;
        rows.push({
          position_id: position.positionId,
          symbol: info.symbol,
          side: position.isLong ? "LONG" : "SHORT",
          position_status: "closed",
          margin_mode: 0,
          avg_open_price: historyAmount(position.entryPrice),
          avg_close_price: historyAmount(position.exitPrice),
          realized_pnl: historyAmount(position.realizedPnl),
          leverage: historyAmount(position.leverage),
          open_timestamp: open,
          close_timestamp: close,
          last_update_time: close,
        });
      }
      if (positions.length < limit) break;
    }
    return success({ rows });
  }
  if (path.endsWith("/liquidations")) {
    const params = location.searchParams;
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const size = Math.max(1, Number(params.get("size") ?? 10));
    const start = Number(params.get("start_t") ?? 0);
    const end = Number(params.get("end_t") ?? Infinity);
    const symbol = params.get("symbol");
    const symbols = nativeSymbols();
    const rows = [];
    const limit = 500;
    for (let offset = 0; offset <= 100000; offset += limit) {
      const { liquidations } = await subgraphQuery<{
        liquidations: {
          id: string;
          marketId: number;
          price: string;
          penalty: string;
          blockTimestamp: string;
        }[];
      }>(LIQUIDATIONS_QUERY, {
        userAddress: state.address!.toLowerCase(),
        limit,
        offset,
      });
      for (const event of liquidations) {
        const timestamp = indexTimeMs(event.blockTimestamp);
        if (timestamp === undefined || timestamp < start || timestamp > end)
          continue;
        const info = symbols.find((item) => item.marketId === event.marketId);
        if (!info || (symbol && symbol !== info.symbol)) continue;
        const price = historyAmount(event.price);
        rows.push({
          liquidation_id: event.id,
          timestamp,
          positions_by_perp: [
            {
              symbol: info.symbol,
              mark_price: price,
              transfer_price: price,
              abs_liquidation_fee: historyAmount(event.penalty),
            },
          ],
        });
      }
      if (liquidations.length < limit) break;
    }
    return success({
      rows: rows.slice((page - 1) * size, page * size),
      meta: { current_page: page, records_per_page: size, total: rows.length },
    });
  }
  if (path.endsWith("/funding_fee/history")) {
    const params = location.searchParams;
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const size = Math.max(1, Number(params.get("size") ?? 10));
    const start = Number(params.get("start_t") ?? 0);
    const end = Number(params.get("end_t") ?? Infinity);
    const symbol = params.get("symbol");
    const symbols = nativeSymbols();
    const market = symbols.find((info) => info.symbol === symbol);
    const rows = [];
    if (!symbol || market) {
      const limit = 500;
      for (let offset = 0; offset <= 100000; offset += limit) {
        const { fundingPayments } = await subgraphQuery<{
          fundingPayments: FundingPayment[];
        }>(FUNDING_PAYMENTS_QUERY, {
          userAddress: state.address!.toLowerCase(),
          marketId: market?.marketId,
          limit,
          offset,
        });
        for (const row of fundingPayments) {
          const time = indexTimeMs(row.blockTimestamp);
          if (time === undefined || time < start || time > end) continue;
          const info = symbols.find((item) => item.marketId === row.marketId);
          if (!info || (symbol && symbol !== info.symbol)) continue;
          // Settlement deltas are negative for payments. The fee column negates a cost.
          const delta = Number(formatUnits(BigInt(row.fundingPaymentUsd), 18));
          rows.push({
            ...row,
            symbol: info.symbol,
            created_time: time,
            payment_type: delta < 0 ? "Pay" : "Receive",
            funding_fee: -delta,
          });
        }
        if (
          fundingPayments.length < limit ||
          (indexTimeMs(fundingPayments[limit - 1].blockTimestamp) ?? Infinity) <
            start
        )
          break;
      }
    }
    return success({
      rows: rows.slice((page - 1) * size, page * size),
      meta: { current_page: page, records_per_page: size, total: rows.length },
    });
  }
  const transfers = path.endsWith("/internal_transfer_history");
  if (transfers || /\/asset\/history$/.test(path)) {
    const params = location.searchParams;
    const side = params.get("side");
    const eventType = transfers
      ? side === "IN"
        ? "transferred_in"
        : "transferred_out"
      : side === "DEPOSIT"
        ? "deposited"
        : side === "WITHDRAW"
          ? "withdrawn"
          : undefined;
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const size = Math.max(1, Number(params.get("size") ?? 100));
    const status = params.get("status");
    const start = Number(params.get("start_t") ?? 0);
    const end = Number(params.get("end_t") ?? Infinity);
    const rows = [];
    // The index returns newest first and also includes internal transfers.
    if (!status || status === "COMPLETED") {
      const limit = 500;
      for (let offset = 0; offset <= 100000; offset += limit) {
        const { vaultEvents } = await subgraphQuery<{ vaultEvents: any[] }>(
          VAULT_EVENTS_QUERY,
          {
            userAddress: state.address!.toLowerCase(),
            eventType,
            limit,
            offset,
          },
        );
        for (const row of vaultEvents) {
          if (eventType && row.eventType !== eventType) continue;
          if (
            !transfers &&
            row.eventType !== "deposited" &&
            row.eventType !== "withdrawn"
          )
            continue;
          const time = indexTimeMs(row.blockTimestamp);
          if (time === undefined || time < start || time > end) continue;
          const token = nativeToken(row.tokenAddress);
          if (params.has("token") && params.get("token") !== token.symbol)
            continue;
          rows.push({
            ...row,
            token: token.symbol,
            amount: Number(formatUnits(BigInt(row.amount), token.decimals)),
            ...(transfers
              ? {
                  // Vault events identify only the wallet whose ledger we read.
                  from_account_id: side === "OUT" ? state.address : "",
                  to_account_id: side === "IN" ? state.address : "",
                  updated_time: time,
                  status: "COMPLETED",
                  side,
                }
              : {
                  side: row.eventType === "withdrawn" ? "WITHDRAW" : "DEPOSIT",
                }),
            trans_status: "COMPLETED",
            chain_id: paxeerChain.id,
            tx_id: row.txHash,
            created_time: time,
          });
        }
        if (
          vaultEvents.length < limit ||
          (indexTimeMs(vaultEvents[limit - 1].blockTimestamp) ?? Infinity) <
            start
        )
          break;
      }
    }
    return success({
      rows: rows.slice((page - 1) * size, page * size),
      meta: { current_page: page, records_per_page: size, total: rows.length },
    });
  }
  if (path.endsWith("/client/statistics/daily") && state.address) {
    // Keep this lazy to avoid the backend/native client initialization cycle.
    const { fetchDailyPnl } = await import("./hooks/perps/useDailyPnl");
    const result = await fetchDailyPnl(state.address);
    const dateFrom = location.searchParams.get("start_date");
    const dateTo = location.searchParams.get("end_date");
    if (!dateFrom || !dateTo)
      throw new Error("Daily statistics dates are required");
    return success({
      rows: fillDailyStatistics(result.rows, dateFrom, dateTo),
    });
  }
  if (path.endsWith("/client/leverage"))
    return success({
      leverage: nativeFormLeverage(
        state,
        location.searchParams.get("symbol") ?? "",
      ),
    });
  throw new NativeCapabilityError(path);
}
export async function getNativeVault(create = false) {
  const address = getNativeSnapshot().address;
  if (!address) throw traderFacingError("Connect your wallet first.");
  let vault = await getVaultAddress(address);
  if (vault === ZERO && create) {
    await createVault();
    vault = await getVaultAddress(address);
  }
  if (vault === ZERO)
    throw traderFacingError("Create your trading vault before continuing.");
  return vault;
}
export function nativeToken(symbolOrAddress: string) {
  const token = Object.values(COLLATERAL_TOKENS).find(
    (token) =>
      token.symbol === symbolOrAddress.toUpperCase() ||
      token.address.toLowerCase() === symbolOrAddress.toLowerCase(),
  );
  if (!token) throw traderFacingError("Choose a supported collateral token.");
  return token;
}
export async function nativeDeposit(inputs: {
  opening?: import("./nativeOpening").OpeningTracker;
  address?: string;
  token?: string;
  amount: string;
  decimals: number;
}) {
  const token = nativeToken(inputs.address ?? inputs.token ?? "USDL");
  const amount = parseUnits(inputs.amount, token.decimals);
  if (amount <= 0n) throw traderFacingError("Enter a positive deposit amount.");
  const vault = await getNativeVault(true);
  const receipt = await deposit(vault, token.address, amount, inputs.opening);
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("paxeer-network:transaction", {
        detail: { blockNumber: receipt.blockNumber },
      }),
    );
  return { ...receipt, hash: receipt.transactionHash };
}
export async function nativeWithdraw(inputs: {
  token: string;
  amount: string | number;
  receiver?: string;
  chainId?: number;
}) {
  const address = getNativeSnapshot().address;
  if (!address) throw traderFacingError("Connect your wallet first.");
  if (
    inputs.receiver &&
    inputs.receiver.toLowerCase() !== address.toLowerCase()
  )
    throw traderFacingError("Withdrawals return to your connected wallet.");
  const token = nativeToken(inputs.token);
  const value = String(inputs.amount);
  if (
    !/^(?:\d+\.?\d*|\.\d+)$/.test(value) ||
    (value.split(".")[1]?.length ?? 0) > token.decimals
  )
    throw traderFacingError(
      `Enter a positive withdrawal amount with at most ${token.decimals} decimal places.`,
    );
  const amount = parseUnits(value, token.decimals);
  if (amount <= 0n)
    throw traderFacingError("Enter a positive withdrawal amount.");
  const receipt = await withdraw(await getNativeVault(), token.address, amount);
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("paxeer-network:transaction", {
        detail: { blockNumber: receipt.blockNumber },
      }),
    );
  return { ...receipt, hash: receipt.transactionHash };
}
