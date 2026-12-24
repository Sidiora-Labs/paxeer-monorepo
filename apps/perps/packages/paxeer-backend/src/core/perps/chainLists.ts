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
import { indexTimeMs } from "./indexRows";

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
  blockNumber?: bigint;
  previous?: readonly Record<string, any>[];
}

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

/** Read the user's active order IDs and hydrate them in one multicall wave. */
export async function readChainOpenOrders(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const ids = (await client.readContract(
    atBlock(buildGetUserOrderIds(account), options.blockNumber),
  )) as readonly bigint[];
  if (ids.length === 0) return [];
  const [orders, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((orderId) =>
        atBlock(buildGetOrder(orderId), options.blockNumber),
      ),
      allowFailure: true,
      ...(options.blockNumber === undefined
        ? {}
        : { blockNumber: options.blockNumber }),
    }),
    client.multicall({
      contracts: ids.map((orderId) =>
        atBlock(buildGetOrderDetails(orderId), options.blockNumber),
      ),
      allowFailure: true,
      ...(options.blockNumber === undefined
        ? {}
        : { blockNumber: options.blockNumber }),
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
    const quantity =
      price > 0 ? (units(field(row, "sizeUsd", 11)) ?? 0) / price : undefined;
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
        size_usd: units(field(row, "sizeUsd", 11)),
        leverage: units(field(row, "leverage", 14)),
        reduce_only: field(row, "reduceOnly", 7),
        status: "NEW",
        created_time: chainCreated,
        updated_time: chainCreated,
      },
    ];
  });
  if (missingFailure)
    throw new Error("Unable to read every open order from the chain");
  if (cachedFailure) Object.assign(rows, { stale: true });
  return rows;
}

/** Read the user's active position IDs and hydrate them in one multicall wave. */
export async function readChainOpenPositions(
  account: Address,
  client: PublicClient = getPublicClient(),
  options: ChainListReadOptions = {},
) {
  const ids = (await client.readContract(
    atBlock(buildGetUserPositionIds(account), options.blockNumber),
  )) as readonly bigint[];
  if (ids.length === 0) return [];
  const [positions, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((positionId) =>
        atBlock(buildGetPosition(positionId), options.blockNumber),
      ),
      allowFailure: true,
      ...(options.blockNumber === undefined
        ? {}
        : { blockNumber: options.blockNumber }),
    }),
    client.multicall({
      contracts: ids.map((positionId) =>
        atBlock(buildGetPositionDetails(positionId), options.blockNumber),
      ),
      allowFailure: true,
      ...(options.blockNumber === undefined
        ? {}
        : { blockNumber: options.blockNumber }),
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
  if (missingFailure)
    throw new Error("Unable to read every open position from the chain");
  if (cachedFailure) Object.assign(rows, { stale: true });
  return rows;
}
