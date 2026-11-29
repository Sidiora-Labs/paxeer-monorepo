import { indexTimeMs } from "./indexRows";

export function formLeverage(
  chosen: number | undefined,
  positions: readonly {
    marketId: number | string;
    leverage?: string;
    openedAt?: string;
  }[],
  marketId: number | undefined,
): number {
  if (chosen !== undefined && Number.isFinite(chosen) && chosen >= 1)
    return chosen;
  if (marketId === undefined) return 2;

  let leverage = 2;
  let newestTime = -Infinity;
  for (const row of positions) {
    if (
      Number(row.marketId) !== marketId ||
      typeof row.leverage !== "string" ||
      row.leverage.length === 0 ||
      /\D/.test(row.leverage)
    )
      continue;
    const raw = BigInt(row.leverage);
    if (raw < 1_000_000_000_000_000_000n) continue;
    const openedAt = indexTimeMs(row.openedAt) ?? -Infinity;
    if (openedAt >= newestTime) {
      leverage = Number(raw / 100_000_000_000_000n) / 10_000;
      newestTime = openedAt;
    }
  }
  return leverage;
}
