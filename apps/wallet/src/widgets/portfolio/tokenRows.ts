/** The rows of the token list and table: PAX first, then the visible holdings in API order. */

import { formatPrice } from '@/lib/format';
import type { TokenIconInput } from '@/lib/token-icons/icons';
import { readTokenPrecision } from '@/widgets/send/useSendableTokens';
import { holdingBalance } from './holdingBalance';
import type { PortfolioHolding } from './holdingTypes';
import { rowFiat } from './figures';

export interface TokenRowModel {
  id: string;
  symbol: string;
  name: string;
  amount: string;
  value: string | null;
  unitPrice: string | null;
  token: TokenIconInput;
  changePercent: number | null;
  valueLoading?: boolean;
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

function holdingRow(holding: PortfolioHolding, unavailable?: string): TokenRowModel {
  const amount = holdingBalance(holding, unavailable);
  const value =
    holding.decimals_known === false || readTokenPrecision(holding.decimals ?? null) === null
      ? null
      : finite(holding.value_usd);
  const price = finite(holding.price_usd);
  const previousPrice = finite(holding.price_usd_24h);
  return {
    id: (holding.contract_address ?? '').toLowerCase(),
    symbol: holding.symbol ?? '???',
    name: holding.name ?? 'Unknown',
    amount,
    value: value !== null ? rowFiat(value) : null,
    unitPrice: price !== null && price > 0 ? formatPrice(price) : null,
    token: { address: holding.contract_address, icon_url: holding.icon_url },
    changePercent:
      price !== null && previousPrice !== null && previousPrice > 0
        ? ((price - previousPrice) / previousPrice) * 100
        : null,
    copyText: holding.contract_address ?? '',
    valueUsd: value,
    priceUsd: price !== null && price > 0 ? price : null,
    amountNumber: finite(amount.replace(/,/g, '')),
  };
}

export function buildTokenRows(input: {
  address?: string;
  amountUnavailable?: string;
  nativeBalance: string;
  nativeValueUsd: number | null;
  paxPrice: number | null;
  nativePriceLoading?: boolean;
  nativeChangePercent?: number | null;
  holdings: readonly PortfolioHolding[];
}): TokenRowModel[] {
  return [
    {
      id: 'pax',
      symbol: 'PAX',
      name: 'Paxeer',
      amount: input.nativeBalance,
      value: input.nativeValueUsd === null ? null : rowFiat(input.nativeValueUsd),
      valueLoading: input.nativePriceLoading,
      unitPrice: input.paxPrice !== null && input.paxPrice > 0 ? formatPrice(input.paxPrice) : null,
      token: { native: true },
      changePercent: input.nativeChangePercent ?? null,
      copyText: input.address ?? '',
      valueUsd: input.nativeValueUsd,
      priceUsd: input.paxPrice !== null && input.paxPrice > 0 ? input.paxPrice : null,
      amountNumber: finite(input.nativeBalance.replace(/,/g, '')),
    },
    ...input.holdings.map((holding) => holdingRow(holding, input.amountUnavailable)),
  ];
}
