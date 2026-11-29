export function listedTradingSymbol(
  requested: string | undefined,
  listedNames: readonly string[],
): string | undefined {
  if (typeof requested !== "string" || requested === "") return undefined;
  if (listedNames.includes(requested)) return requested;
  const nativeName = requested
    .toUpperCase()
    .replace(/^PERP_/, "")
    .replace(/_USDC$/, "");
  const fullName = `PERP_${nativeName}_USDC`;
  return listedNames.includes(fullName) ? fullName : undefined;
}

export function catalogNamesText(
  catalog: readonly { symbol: string; enabled: boolean }[],
): string {
  return catalog.map((entry) => `${entry.symbol}:${entry.enabled}`).join(",");
}
