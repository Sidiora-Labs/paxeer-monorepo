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

/** Read the user's active order IDs and hydrate them in one multicall wave. */
export async function readChainOpenOrders(
  account: Address,
  client: PublicClient = getPublicClient(),
) {
  const ids = (await client.readContract(
    buildGetUserOrderIds(account),
  )) as readonly bigint[];
  if (ids.length === 0) return [];
  const [orders, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((orderId) => buildGetOrder(orderId)),
      allowFailure: true,
    }),
    client.multicall({
      contracts: ids.map((orderId) => buildGetOrderDetails(orderId)),
      allowFailure: true,
    }),
  ]);
  return ids.flatMap((id, index) => {
    const order = orders[index];
    const detail = details[index];
    if (order.status !== "success" || detail.status !== "success") return [];
    const active = field(order.result as Tuple, "active", 10);
    if (active !== true) return [];
    const row = detail.result as Tuple;
    const orderType = Number(field(row, "orderType", 4));
    const triggerPrice = field(row, "triggerPrice", 9) as bigint;
    const limitPrice = field(row, "limitPrice", 8) as bigint;
    const price = units(limitPrice > 0n ? limitPrice : triggerPrice) ?? 0;
    const quantity =
      price > 0 ? (units(field(row, "sizeUsd", 11)) ?? 0) / price : undefined;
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
        created_time: undefined,
        updated_time: undefined,
      },
    ];
  });
}

/** Read the user's active position IDs and hydrate them in one multicall wave. */
export async function readChainOpenPositions(
  account: Address,
  client: PublicClient = getPublicClient(),
) {
  const ids = (await client.readContract(
    buildGetUserPositionIds(account),
  )) as readonly bigint[];
  if (ids.length === 0) return [];
  const [positions, details] = await Promise.all([
    client.multicall({
      contracts: ids.map((positionId) => buildGetPosition(positionId)),
      allowFailure: true,
    }),
    client.multicall({
      contracts: ids.map((positionId) => buildGetPositionDetails(positionId)),
      allowFailure: true,
    }),
  ]);
  return ids.flatMap((id, index) => {
    const position = positions[index];
    const detail = details[index];
    if (position.status !== "success" || detail.status !== "success") return [];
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
}
