type CollateralHoldingRow = {
  token: string;
  holding: number;
  frozen: number;
  pending_short: number;
  isolated_margin: number;
  isolated_order_frozen: number;
  updated_time: number;
};

export function collateralHoldingRows(
  collateral: number | null | undefined,
  previous: CollateralHoldingRow[] = [],
): CollateralHoldingRow[] {
  if (typeof collateral !== "number" || !Number.isFinite(collateral)) {
    return previous.length === 0 ? previous : [];
  }
  if (
    previous.length === 1 &&
    previous[0].token === "USDC" &&
    previous[0].holding === collateral
  ) {
    return previous;
  }
  return [
    {
      token: "USDC",
      holding: collateral,
      frozen: 0,
      pending_short: 0,
      isolated_margin: 0,
      isolated_order_frozen: 0,
      updated_time: 0,
    },
  ];
}
