export function shouldRenderCustomSeriesLegend(
  isMobile: boolean,
  symbol?: string | null,
): boolean {
  return isMobile && Boolean(symbol);
}
