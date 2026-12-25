import { formatUnits, type Address, type PublicClient } from "viem";
import {
  buildGetOrder,
  buildGetOrderDetails,
  buildGetPosition,
  buildGetPositionDetails,
  buildGetUserOrderIds,
  buildGetUserPositionIds,
} from "./calls";
import { getPublicClient } from "../viem/clients";
import { PERPS_MARKETS } from "./config";
import { baseQuantity, indexTimeMs, quantityAtPrice } from "./indexRows";

type Tuple = readonly unknown[] | Record<string, unknown>;

function field(tuple: Tuple, name: string, index: number): unknown {
  return Array.isArray(tuple)
    ? tuple[index]
    : (tuple as Record<string, unknown>)[name];
}

function marketSymbol(marketId: unknown) {
  const market = PERPS_MARKETS.find(
    (item) => item.marketId === Number(marketId),
  );
  return market ? `PERP_${market.symbol}_USDC` : undefined;
}

function units(value: unknown, decimals = 18) {
  return typeof value === "bigint"
    ? Number(formatUnits(value, decimals))
    : undefined;
}

export interface ChainListReadOptions {
  /** A receipt block is a lower bound. Reads use the newest block at or above it. */
  requiredBlock?: bigint;
  /** @deprecated Use requiredBlock. Kept for callers compiled against the old API. */
  blockNumber?: bigint;
  previous?: readonly Record<string, any>[];
  /** Asked only when the client's endpoint has not reached the required block. */
  endpoints?: () => readonly PublicClient[];
}

export type ChainListRows = any[] & {
  blockNumber?: bigint;
  stale?: boolean;
};

function atBlock(call: any, blockNumber?: bigint): any {
  return blockNumber === undefined ? call : { ...call, blockNumber };
}

function previousRow(
  previous: readonly Record<string, any>[],
  id: bigint,
  key: string,
) {
  return previous.find((row) => String(row[key]) === String(id));
}

const ENDPOINT_WAIT_MS = 5_000;
const ENDPOINT_POLL_MS = 200;

/** Endpoints are ranked by speed, so the first one can stand many blocks behind the others. */
export async function endpointAtBlock(
  endpoints: readonly PublicClient[],
  requiredBlock: bigint,
) {
  const deadline = Date.now() + ENDPOINT_WAIT_MS;
  let reached = false;
  const waitForEndpoint = async (client: PublicClient) => {
    while (!reached && Date.now() < deadline) {
      try {
        const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
        if (blockNumber >= requiredBlock) {
          reached = true;
          return { client, blockNumber };
        }
      } catch {
        // A failed endpoint stays out of this read. Another endpoint may be current.
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(ENDPOINT_POLL_MS, remaining)),
      );
    }
    throw new Error("Chain endpoint did not reach the required block");
  };
  try {
    return await Promise.any(endpoints.map(waitForEndpoint));
  } catch {
    return undefined;
  }
}

async function readBlock(
  client: PublicClient,
  options: ChainListReadOptions,
): Promise<{ client: PublicClient; blockNumber?: bigint; behind: boolean }> {
  const requiredBlock = options.requiredBlock ?? options.blockNumber;
  const latest =
    typeof (client as any).getBlockNumber === "function"
      ? await (client as any).getBlockNumber({ cacheTime: 0 })
      : undefined;
  // Test doubles and older clients may not expose getBlockNumber. Real viem
  // clients do, and this check prevents a lagging endpoint from regressing UI.
  if (
    latest !== undefined &&
    requiredBlock !== undefined &&
    latest < requiredBlock
  ) {
    const ahead = options.endpoints
      ? await endpointAtBlock(options.endpoints(), requiredBlock)
      : undefined;
    return ahead
      ? { ...ahead, behind: false }
      : { client, blockNumber: latest, behind: true };
  }
  return { client, blockNumber: latest ?? requiredBlock, behind: false };
}

function decorateRows(
  rows: any[],
  blockNumber: bigint | undefined,
  stale: boolean,
): ChainListRows {
  Object.defineProperties(rows, {
    blockNumber: { configurable: true, value: blockNumber },
    stale: { configurable: true, value: stale },
  });
  return rows as ChainListRows;
}

const MAX_IN_FLIGHT_READS = 8;
const RETRY_DELAY_MS = 150;
const READ_TRIES = 3;

type ReadResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

function sameAddress(left: unknown, right: Address): boolean {
  return typeof left === "string" && left.toLowerCase() === right.toLowerCase();
}

async function readContractWithRetry<T>(
  client: PublicClient,
  call: any,
  blockNumber: bigint | undefined,
): Promise<ReadResult<T>> {
  let error: unknown;
  for (let attempt = 0; attempt < READ_TRIES; attempt += 1) {
    try {
      return {
        ok: true,
        value: (await client.readContract(atBlock(call, blockNumber))) as T,
      };
    } catch (caught) {
      error = caught;
      if (attempt < READ_TRIES - 1)
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
  return { ok: false, error };
}

/** One address can answer from several nodes, so a block it has reached can still be refused once. */
async function readIds(
  client: PublicClient,
  call: any,
  blockNumber: bigint | undefined,
) {
  const listed = await readContractWithRetry<readonly bigint[]>(
    client,
    call,
    blockNumber,
  );
  if (!listed.ok) throw listed.error;
  return listed.value;
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  worker: (value: T) => Promise<R>,
): Promise<R[]> {
  const result = new Array<R>(values.length);
  let next = 0;
  async function run() {
    while (true) {
      const index = next++;
      if (index >= values.length) return;
      result[index] = await worker(values[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_IN_FLIGHT_READS, values.length) }, () =>
      run(),
    ),
  );
  return result;
}

/** Read the user's active order IDs and hydrate each row with direct calls. */
export async function readChainOpenOrders(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const read = await readBlock(client, options);
  if (read.behind) {
    if (options.previous !== undefined)
      return decorateRows([...options.previous], read.blockNumber, true);
    throw new Error("Chain endpoint is behind the required block");
  }
  const blockNumber = read.blockNumber;
  client = read.client;
  const listed = await readIds(
    client,
    buildGetUserOrderIds(account),
    blockNumber,
  );
  // The chain keeps no time of an order; its ids count up, so the newest comes first.
  const ids = [...listed].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  if (ids.length === 0) return decorateRows([], blockNumber, false);
  let missingFailure = false;
  let cachedFailure = false;
  const rows = (
    await mapWithConcurrency(ids, async (id) => {
      // getOrderDetails has every display field, but only getOrder exposes active.
      const order = await readContractWithRetry(
        client,
        buildGetOrder(id),
        blockNumber,
      );
      if (!order.ok) {
        const old = previousRow(options.previous ?? [], id, "order_id");
        if (old) {
          cachedFailure = true;
          return old;
        }
        missingFailure = true;
        return undefined;
      }
      const orderRow = order.value as Tuple;
      if (!sameAddress(field(orderRow, "user", 0), account)) return undefined;
      if (field(orderRow, "active", 10) !== true) return undefined;
      const detail = await readContractWithRetry(
        client,
        buildGetOrderDetails(id),
        blockNumber,
      );
      if (!detail.ok) {
        const old = previousRow(options.previous ?? [], id, "order_id");
        if (old) {
          cachedFailure = true;
          return old;
        }
        missingFailure = true;
        return undefined;
      }
      const row = detail.value as Tuple;
      const orderType = Number(field(row, "orderType", 4));
      const triggerPrice = field(row, "triggerPrice", 9) as bigint;
      const limitPrice = field(row, "limitPrice", 8) as bigint;
      const reference = limitPrice > 0n ? limitPrice : triggerPrice;
      // a stop-market order has no price of its own, only a trigger
      const price =
        orderType === 5 && limitPrice === 0n
          ? undefined
          : (units(reference) ?? 0);
      const sizeUsd = field(row, "sizeUsd", 11) as bigint;
      const sizeBase = field(row, "sizeBase", 12) as bigint;
      const filledBase = field(row, "filledBase", 13) as bigint;
      const quantity =
        // the keeper sizes a stop loss or take profit in base units
        (orderType === 2 || orderType === 3) && sizeBase > 0n
          ? baseQuantity(sizeBase)
          : reference > 0n && typeof sizeUsd === "bigint"
            ? quantityAtPrice(sizeUsd, reference)
            : undefined;
      const filledQuantity =
        typeof filledBase === "bigint" ? baseQuantity(filledBase) : undefined;
      const chainCreated = indexTimeMs(
        field(row, "createdAt", 18) ?? field(row, "timestamp", 18),
      );
      const type =
        orderType === 0
          ? "LIMIT"
          : orderType === 1
            ? "STOP_LIMIT"
            : orderType === 2
              ? "TAKE_PROFIT"
              : orderType === 3
                ? "STOP_LOSS"
                : orderType === 5
                  ? "STOP_MARKET"
                  : "MARKET";
      return {
        order_id: String(id),
        symbol: marketSymbol(field(row, "marketId", 2)),
        order_type: type,
        type,
        side: field(row, "isLong", 3) ? "BUY" : "SELL",
        order_price: price,
        price,
        ...(orderType === 0 ? {} : { trigger_price: units(triggerPrice) }),
        order_quantity: quantity,
        quantity,
        size_usd: units(sizeUsd),
        requested_quantity: quantity,
        filled_quantity: filledQuantity,
        total_executed_quantity: filledQuantity,
        leverage: units(field(row, "leverage", 14)),
        reduce_only: field(row, "reduceOnly", 7),
        native_order_type: orderType,
        native_is_long: field(row, "isLong", 3),
        native_market_id: Number(field(row, "marketId", 2)),
        native_trigger_price:
          typeof triggerPrice === "bigint"
            ? triggerPrice.toString()
            : undefined,
        native_size_base:
          typeof sizeBase === "bigint" ? sizeBase.toString() : undefined,
        status: "NEW",
        created_time: chainCreated,
        updated_time: chainCreated,
      };
    })
  ).filter((row): row is Record<string, any> => row !== undefined);
  if (missingFailure && rows.length === 0 && options.previous === undefined)
    throw new Error("Unable to read every open order from the chain");
  // A partial answer must never replace a visible list with an empty one.
  if (missingFailure && rows.length === 0 && options.previous !== undefined)
    return decorateRows([...options.previous], blockNumber, true);

  // The keeper sizes attached legs with the position's base size and flips
  // its direction. Match those chain fields and the position's stored price,
  // rather than guessing from market and side alone.
  const attached = rows.filter(
    (row) =>
      (row.native_order_type === 2 || row.native_order_type === 3) &&
      row.reduce_only === true,
  );
  if (attached.length) {
    try {
      const positions = await readChainOpenPositions(account, client, {
        requiredBlock: blockNumber,
      });
      for (const row of attached) {
        const match = positions.find((position) => {
          if (position.marketId !== row.native_market_id) return false;
          if (Boolean(position.isLong) === Boolean(row.native_is_long))
            return false;
          if (String(position.sizeBase ?? "") !== String(row.native_size_base))
            return false;
          const expected =
            row.native_order_type === 2
              ? position.takeProfitPrice
              : position.stopLossPrice;
          return (
            expected !== undefined &&
            String(expected) === String(row.native_trigger_price)
          );
        });
        if (!match) continue;
        const quantity =
          typeof match.sizeBase === "string"
            ? baseQuantity(BigInt(match.sizeBase))
            : undefined;
        const child = {
          order_id: row.order_id,
          algo_order_id: row.order_id,
          symbol: row.symbol,
          type: row.type,
          order_type: row.order_type,
          algo_type: row.type,
          parent_algo_type: "POSITIONAL_TP_SL",
          side: row.side,
          trigger_price: row.trigger_price,
          order_price: row.trigger_price,
          price: row.trigger_price,
          order_quantity: quantity,
          quantity,
          reduce_only: true,
          status: row.status,
          native_position_id: match.positionId,
          position_id: match.positionId,
        };
        Object.assign(row, {
          algo_type: "POSITIONAL_TP_SL",
          algo_order_id: row.order_id,
          native_position_id: match.positionId,
          position_id: match.positionId,
          order_quantity: quantity,
          quantity,
          requested_quantity: quantity,
          order_price: row.trigger_price,
          price: row.trigger_price,
          child_orders: [child],
        });
      }
    } catch {
      // Keep an unmatched trigger as a normal order if the position read is
      // unavailable. The chain order itself remains visible.
    }
  }
  return decorateRows(rows, blockNumber, cachedFailure || missingFailure);
}

/** Read the user's active position IDs and hydrate each row with direct calls. */
export async function readChainOpenPositions(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const read = await readBlock(client, options);
  if (read.behind) {
    if (options.previous !== undefined)
      return decorateRows([...options.previous], read.blockNumber, true);
    throw new Error("Chain endpoint is behind the required block");
  }
  const blockNumber = read.blockNumber;
  client = read.client;
  const ids = await readIds(
    client,
    buildGetUserPositionIds(account),
    blockNumber,
  );
  if (ids.length === 0) return decorateRows([], blockNumber, false);
  let missingFailure = false;
  let cachedFailure = false;
  const rows = (
    await mapWithConcurrency(ids, async (id) => {
      // getPositionDetails has the extra display fields, while active is only on getPosition.
      const position = await readContractWithRetry(
        client,
        buildGetPosition(id),
        blockNumber,
      );
      if (!position.ok) {
        const old = previousRow(options.previous ?? [], id, "positionId");
        if (old) {
          cachedFailure = true;
          return old;
        }
        missingFailure = true;
        return undefined;
      }
      const row = position.value as Tuple;
      if (!sameAddress(field(row, "user", 0), account)) return undefined;
      if (field(row, "active", 9) !== true) return undefined;
      const detail = await readContractWithRetry(
        client,
        buildGetPositionDetails(id),
        blockNumber,
      );
      if (!detail.ok) {
        const old = previousRow(options.previous ?? [], id, "positionId");
        if (old) {
          cachedFailure = true;
          return old;
        }
        missingFailure = true;
        return undefined;
      }
      const extra = detail.value as Tuple;
      const sizeUsd = units(field(row, "sizeUsd", 3)) ?? 0;
      const entryPrice = units(field(row, "entryPrice", 7)) ?? 0;
      const sizeBase = field(extra, "sizeBase", 4);
      return {
        positionId: String(id),
        userAddress: String(field(row, "user", 0)),
        marketId: Number(field(row, "marketId", 1)),
        isLong: field(row, "isLong", 2),
        sizeUsd: String(field(row, "sizeUsd", 3)),
        leverage: String(field(extra, "leverage", 7)),
        entryPrice: String(field(row, "entryPrice", 7)),
        collateralToken: String(field(row, "collateralToken", 5)),
        collateralAmount: String(field(row, "collateralAmount", 6)),
        collateralUsd: String(field(row, "collateralUsd", 4)),
        status: "open",
        openedAt: String(field(row, "timestamp", 8)),
        market: { symbol: marketSymbol(field(row, "marketId", 1)) },
        sizeBase:
          typeof sizeBase === "bigint" ? sizeBase.toString() : undefined,
        liquidationPrice: String(field(extra, "liquidationPrice", 10)),
        fundingOwedUsd: String(field(extra, "fundingOwedUsd", 9)),
        takeProfitPrice: String(field(extra, "takeProfitPrice", 11)),
        stopLossPrice: String(field(extra, "stopLossPrice", 12)),
        position_qty:
          entryPrice > 0
            ? (sizeUsd / entryPrice) * (field(row, "isLong", 2) ? 1 : -1)
            : 0,
      };
    })
  ).filter((row): row is Record<string, any> => row !== undefined);
  if (missingFailure && rows.length === 0 && options.previous === undefined)
    throw new Error("Unable to read every open position from the chain");
  if (missingFailure && rows.length === 0 && options.previous !== undefined)
    return decorateRows([...options.previous], blockNumber, true);
  return decorateRows(rows, blockNumber, cachedFailure || missingFailure);
}
