import { formatUnits } from "viem";

export interface PositionDetailFields {
  sizeBase?: string;
  liquidationPrice?: string;
  fundingOwedUsd?: string;
  takeProfitPrice?: string;
  stopLossPrice?: string;
}

export type PositionDetailsById = Record<string, PositionDetailFields>;

export function positionBaseQuantity(
  sizeBase: string | undefined,
  size: number,
  entry: number,
  isLong: boolean,
): number {
  return typeof sizeBase === "string" &&
    /^\d+$/.test(sizeBase) &&
    BigInt(sizeBase) > 0n
    ? Number(formatUnits(BigInt(sizeBase), 18)) * (isLong ? 1 : -1)
    : entry > 0
      ? (size / entry) * (isLong ? 1 : -1)
      : 0;
}

export function positionMarginRate(
  leverage: number,
  collateral: number,
  size: number,
): number {
  if (Number.isFinite(leverage) && leverage > 0) return 1 / leverage;
  const rate = size > 0 ? collateral / size : 0;
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
}

export function rowFundingFee(fundingOwedUsd: number | undefined) {
  if (fundingOwedUsd === undefined || !Number.isFinite(fundingOwedUsd))
    return undefined;
  return fundingOwedUsd === 0 ? 0 : -fundingOwedUsd;
}

export function positionDetailFields(answer: unknown): PositionDetailFields {
  const fields: PositionDetailFields = {};
  if (typeof answer !== "object" || answer === null) return fields;
  if (
    "sizeBase" in answer &&
    typeof answer.sizeBase === "bigint" &&
    answer.sizeBase > 0n
  )
    fields.sizeBase = answer.sizeBase.toString();
  if (
    "liquidationPrice" in answer &&
    typeof answer.liquidationPrice === "bigint" &&
    answer.liquidationPrice >= 0n
  )
    fields.liquidationPrice = answer.liquidationPrice.toString();
  if ("fundingOwedUsd" in answer && typeof answer.fundingOwedUsd === "bigint")
    fields.fundingOwedUsd = answer.fundingOwedUsd.toString();
  if ("takeProfitPrice" in answer && typeof answer.takeProfitPrice === "bigint")
    fields.takeProfitPrice = answer.takeProfitPrice.toString();
  if ("stopLossPrice" in answer && typeof answer.stopLossPrice === "bigint")
    fields.stopLossPrice = answer.stopLossPrice.toString();
  return fields;
}

export async function readPositionDetails(
  ids: readonly string[],
  read: (id: string) => Promise<unknown>,
  previous: Readonly<PositionDetailsById> = {},
): Promise<PositionDetailsById> {
  const details: PositionDetailsById = {};
  for (const id of ids) {
    try {
      details[id] = positionDetailFields(await read(id));
    } catch {
      if (Object.hasOwn(previous, id)) details[id] = previous[id];
    }
  }
  return details;
}

export function mergePositionDetails<
  T extends { positionId: string | number | bigint },
>(
  positions: readonly T[],
  details: Readonly<PositionDetailsById>,
): (T & PositionDetailFields)[] {
  return positions.map((position) => {
    const id = String(position.positionId);
    if (!Object.hasOwn(details, id)) return position;
    const detail = details[id];
    return {
      ...position,
      ...detail,
      full_tp_sl: {
        tp_trigger_price: detail.takeProfitPrice
          ? Number(formatUnits(BigInt(detail.takeProfitPrice), 18))
          : undefined,
        sl_trigger_price: detail.stopLossPrice
          ? Number(formatUnits(BigInt(detail.stopLossPrice), 18))
          : undefined,
      },
    };
  });
}

export function oneWaveAtATime(wave: () => Promise<void>): () => void {
  let running = false;
  let pending = false;
  async function run() {
    running = true;
    try {
      await wave();
    } catch {
    } finally {
      running = false;
      if (pending) {
        pending = false;
        void run();
      }
    }
  }
  return () => {
    if (running) pending = true;
    else void run();
  };
}
