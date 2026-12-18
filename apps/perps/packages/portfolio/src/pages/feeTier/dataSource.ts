import type { FeeDataType } from "./feeTier.script";

// Default parameters from modules/perps/types/params.go. Governance and
// maker rebates can change the effective rates shown in the account header.
export const dataSource: FeeDataType[] = [
  { tier: 0, volume_min: 0, maker_fee: "0.015%", taker_fee: "0.045%" },
  { tier: 1, volume_min: 5_000_000, maker_fee: "0.012%", taker_fee: "0.04%" },
  { tier: 2, volume_min: 25_000_000, maker_fee: "0.008%", taker_fee: "0.035%" },
  { tier: 3, volume_min: 100_000_000, maker_fee: "0.004%", taker_fee: "0.03%" },
  { tier: 4, volume_min: 500_000_000, maker_fee: "0%", taker_fee: "0.028%" },
  { tier: 5, volume_min: 2_000_000_000, maker_fee: "0%", taker_fee: "0.026%" },
  { tier: 6, volume_min: 7_000_000_000, maker_fee: "0%", taker_fee: "0.024%" },
];
