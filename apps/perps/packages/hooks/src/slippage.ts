export const SLIPPAGE_STORAGE_KEY = "paxeer-network-slippage";
export const DEFAULT_SLIPPAGE_PERCENT = 1;

export function parseStoredSlippage(value: string | null): number {
  if (!value || value === '""') return DEFAULT_SLIPPAGE_PERCENT;

  try {
    const parsed = JSON.parse(value);
    const slippage = Number(parsed);
    return Number.isFinite(slippage) && slippage >= 0 && slippage <= 3
      ? slippage
      : DEFAULT_SLIPPAGE_PERCENT;
  } catch {
    return DEFAULT_SLIPPAGE_PERCENT;
  }
}

export function getStoredSlippage(): number {
  if (typeof window === "undefined") return DEFAULT_SLIPPAGE_PERCENT;
  try {
    return parseStoredSlippage(
      window.localStorage.getItem(SLIPPAGE_STORAGE_KEY),
    );
  } catch {
    return DEFAULT_SLIPPAGE_PERCENT;
  }
}

export function applyOpeningSlippage<T extends { reduce_only: boolean }>(
  orders: T[],
  slippage: number,
): T[] {
  return orders.map((order) =>
    order.reduce_only ? order : { ...order, slippage },
  );
}

export function applyMarketSlippage<T extends object>(
  order: T,
  slippage: number,
): T & { slippage: number } {
  return { ...order, slippage };
}
