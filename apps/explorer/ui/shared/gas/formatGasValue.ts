import type { GasPriceInfo } from 'types/api/stats';
import type { GasUnit } from 'types/client/gasTracker';

import { formatMoney } from 'lib/formatMarket';
import gasPriceGwei from 'lib/gasPriceGwei';
import { currencyUnits } from 'lib/units';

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
