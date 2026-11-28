export function isStableHolding(key: string): boolean {
  return key === "USDC";
}

export function sameAssetName(
  key: string,
  selectedAsset: string,
  displayName: (key: string) => string,
): boolean {
  return displayName(key) === displayName(selectedAsset);
}
