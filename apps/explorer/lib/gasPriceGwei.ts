import type { GasPriceInfo } from 'types/api/stats';

// The decimal quote may be rounded up even when the exact wei amount is available.
export default function gasPriceGwei(data?: GasPriceInfo | null) {
  if (typeof data?.wei === 'string' && /^\d+$/.test(data.wei)) {
    const gwei = Number(data.wei) / 1e9;
    if (Number.isFinite(gwei)) {
      return gwei;
    }
  }
  return data?.price;
}
