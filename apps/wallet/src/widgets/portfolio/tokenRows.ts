/** The rows of the token list and table: PAX first, then the visible holdings in API order. */

import { formatPrice } from '@/lib/format';
import { PAX_ICON_URL } from '@/lib/constants';
import { holdingBalance } from './holdingBalance';
import { DEFAULT_TOKEN_ICON, type PortfolioHolding } from './holdingTypes';
import { rowFiat } from './figures';

export interface TokenRowModel {
  id: string;
  symbol: string;
  name: string;
  amount: string;
  value: string | null;
  unitPrice: string | null;
  logo?: string;
  copyText: string;
  /** Sort keys; null when unknown (sorted last). */
  valueUsd: number | null;
  priceUsd: number | null;
  amountNumber: number | null;
}

function finite(text: string | number | null | undefined): number | null {
  if (text == null || text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function holdingRow(holding: PortfolioHolding): TokenRowModel {
  const value = finite(holding.value_usd);
  const price = finite(holding.price_usd);
  const amount = holdingBalance(holding);
  return {
    id: (holding.contract_address ?? '').toLowerCase(),
    symbol: holding.symbol ?? '???',
    name: holding.name ?? 'Unknown',
    amount,
    value: value !== null ? rowFiat(value) : null,
    unitPrice: price !== null && price > 0 ? formatPrice(price) : null,
    logo: holding.icon_url || DEFAULT_TOKEN_ICON,
    copyText: holding.contract_address ?? '',
    valueUsd: value,
    priceUsd: price !== null && price > 0 ? price : null,
    amountNumber: finite(amount.replace(/,/g, '')),
  };
}

export function buildTokenRows(input: {
  address?: string;
  nativeBalance: string;
  nativeValueUsd: number;
  paxPrice: number;
  holdings: readonly PortfolioHolding[];
}): TokenRowModel[] {
  return [
    {
      id: 'pax',
      symbol: 'PAX',
      name: 'Paxeer',
      amount: input.nativeBalance,
      value: rowFiat(input.nativeValueUsd),
      unitPrice: input.paxPrice > 0 ? formatPrice(input.paxPrice) : null,
      logo: PAX_ICON_URL,
      copyText: input.address ?? '',
      valueUsd: input.nativeValueUsd,
      priceUsd: input.paxPrice > 0 ? input.paxPrice : null,
      amountNumber: finite(input.nativeBalance.replace(/,/g, '')),
    },
    ...input.holdings.map(holdingRow),
  ];
}
