import type { GasPriceInfo } from 'types/api/stats';
import type { GasUnit } from 'types/client/gasTracker';

import { formatMoney } from 'lib/formatMarket';
import { currencyUnits } from 'lib/units';

// The display price can be rounded up even when the wei estimate is exact.
export function gasPriceGwei(data?: GasPriceInfo | null) {
  if (data?.wei && /^\d+$/.test(data.wei) && Number.isSafeInteger(Number(data.wei))) {
    return Number(data.wei) / 1e9;
  }
  return data?.price;
}

export default function formatGasValue(data: GasPriceInfo, unit: GasUnit) {
  switch (unit) {
    case 'gwei': {
      const price = gasPriceGwei(data);
      if (price == null) {
        return `N/A ${ currencyUnits.gwei }`;
      }

      if (price < 0.1) {
        return `< 0.1 ${ currencyUnits.gwei }`;
      }

      return `${ price.toLocaleString(undefined, { maximumFractionDigits: 3 }) } ${ currencyUnits.gwei }`;
    }

    case 'usd': {
      if (data.fiat_price == null) {
        return `$N/A`;
      }

      if (Number(data.fiat_price) < 0.01) {
        return `< $0.01`;
      }

      return formatMoney(data.fiat_price) ?? '$N/A';
    }
  }
}
