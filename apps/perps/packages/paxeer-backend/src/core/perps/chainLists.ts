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

async function readBlock(
  client: PublicClient,
  options: ChainListReadOptions,
): Promise<{ blockNumber?: bigint; behind: boolean }> {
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
  )
    return { blockNumber: latest, behind: true };
  return { blockNumber: latest ?? requiredBlock, behind: false };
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

/** Read the user's active order IDs and hydrate them in one multicall wave. */
export async function readChainOpenOrders(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const read = await readBlock(client, options);
  if (read.behind) {
    if (options.previous?.length)
      return decorateRows([...options.previous], read.blockNumber, true);
    throw new Error("Chain endpoint is behind the required block");
  }
  const blockNumber = read.blockNumber;
  const ids = (await client.readContract(
    atBlock(buildGetUserOrderIds(account), blockNumber),
  )) as readonly bigint[];
  if (ids.length === 0) return decorateRows([], blockNumber, false);
  const [orders, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((orderId) =>
        atBlock(buildGetOrder(orderId), blockNumber),
      ),
      allowFailure: true,
      ...(blockNumber === undefined ? {} : { blockNumber }),
    }),
    client.multicall({
      contracts: ids.map((orderId) =>
        atBlock(buildGetOrderDetails(orderId), blockNumber),
      ),
      allowFailure: true,
      ...(blockNumber === undefined ? {} : { blockNumber }),
    }),
  ]);
  let missingFailure = false;
  let cachedFailure = false;
  const rows = ids.flatMap((id, index) => {
    const order = orders[index];
    const detail = details[index];
    if (order.status !== "success" || detail.status !== "success") {
      const old = previousRow(options.previous ?? [], id, "order_id");
      if (old) {
        cachedFailure = true;
        return [old];
      }
      missingFailure = true;
      return [];
    }
    const active = field(order.result as Tuple, "active", 10);
    if (active !== true) return [];
    const row = detail.result as Tuple;
    const orderType = Number(field(row, "orderType", 4));
    const triggerPrice = field(row, "triggerPrice", 9) as bigint;
    const limitPrice = field(row, "limitPrice", 8) as bigint;
    const price = units(limitPrice > 0n ? limitPrice : triggerPrice) ?? 0;
    const sizeUsd = field(row, "sizeUsd", 11) as bigint;
    const filledBase = field(row, "filledBase", 13) as bigint;
    const quantity =
      price > 0 && typeof sizeUsd === "bigint"
        ? quantityAtPrice(sizeUsd, limitPrice > 0n ? limitPrice : triggerPrice)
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
    return [
      {
        order_id: String(id),
        symbol: marketSymbol(field(row, "marketId", 2)),
        order_type: type,
        type,
        side: field(row, "isLong", 3) ? "BUY" : "SELL",
        order_price: price,
        price,
        trigger_price: units(triggerPrice),
        order_quantity: quantity,
        quantity,
        size_usd: units(sizeUsd),
        requested_quantity: quantity,
        filled_quantity: filledQuantity,
        total_executed_quantity: filledQuantity,
        leverage: units(field(row, "leverage", 14)),
        reduce_only: field(row, "reduceOnly", 7),
        status: "NEW",
        created_time: chainCreated,
        updated_time: chainCreated,
      },
    ];
  });
  if (missingFailure && rows.length === 0 && !options.previous?.length)
    throw new Error("Unable to read every open order from the chain");
  // A partial answer must never replace a visible list with an empty one.
  if (missingFailure && rows.length === 0 && options.previous?.length)
    return decorateRows([...options.previous], blockNumber, true);
  return decorateRows(rows, blockNumber, cachedFailure || missingFailure);
}

/** Read the user's active position IDs and hydrate them in one multicall wave. */
export async function readChainOpenPositions(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const read = await readBlock(client, options);
  if (read.behind) {
    if (options.previous?.length)
      return decorateRows([...options.previous], read.blockNumber, true);
    throw new Error("Chain endpoint is behind the required block");
  }
  const blockNumber = read.blockNumber;
  const ids = (await client.readContract(
    atBlock(buildGetUserPositionIds(account), blockNumber),
  )) as readonly bigint[];
  if (ids.length === 0) return decorateRows([], blockNumber, false);
  const [positions, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((positionId) =>
        atBlock(buildGetPosition(positionId), blockNumber),
      ),
      allowFailure: true,
      ...(blockNumber === undefined ? {} : { blockNumber }),
    }),
    client.multicall({
      contracts: ids.map((positionId) =>
        atBlock(buildGetPositionDetails(positionId), blockNumber),
      ),
      allowFailure: true,
      ...(blockNumber === undefined ? {} : { blockNumber }),
    }),
  ]);
  let missingFailure = false;
  let cachedFailure = false;
  const rows = ids.flatMap((id, index) => {
    const position = positions[index];
    const detail = details[index];
    if (position.status !== "success" || detail.status !== "success") {
      const old = previousRow(options.previous ?? [], id, "positionId");
      if (old) {
        cachedFailure = true;
        return [old];
      }
      missingFailure = true;
      return [];
    }
    const row = position.result as Tuple;
    if (field(row, "active", 9) !== true) return [];
    const extra = detail.result as Tuple;
    const sizeUsd = units(field(row, "sizeUsd", 3)) ?? 0;
    const entryPrice = units(field(row, "entryPrice", 7)) ?? 0;
    const sizeBase = field(extra, "sizeBase", 4);
    return [
      {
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
        position_qty:
          entryPrice > 0
            ? (sizeUsd / entryPrice) * (field(row, "isLong", 2) ? 1 : -1)
            : 0,
      },
    ];
  });
  if (missingFailure && rows.length === 0 && !options.previous?.length)
    throw new Error("Unable to read every open position from the chain");
  if (missingFailure && rows.length === 0 && options.previous?.length)
    return decorateRows([...options.previous], blockNumber, true);
  return decorateRows(rows, blockNumber, cachedFailure || missingFailure);
}
