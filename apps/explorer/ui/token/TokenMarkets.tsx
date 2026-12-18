import { Grid } from '@chakra-ui/react';
import type { UseQueryResult } from '@tanstack/react-query';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { TokenInfo } from 'types/api/token';

import type { ResourceError } from 'lib/api/resources';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import { formatHolders, formatMoney, formatPrice } from 'lib/formatMarket';
import StatTile from 'ui/shared/Page/StatTile';

interface Props {
  tokenQuery: UseQueryResult<TokenInfo, ResourceError<unknown>>;
}

export function hasMarketValue(value: string | null | undefined): value is string {
  return value != null && value !== '' && BigNumber(value).isFinite();
}

const TokenMarkets = ({ tokenQuery }: Props) => {
  throwOnResourceLoadError(tokenQuery);
  const data = tokenQuery.isPlaceholderData ? undefined : tokenQuery.data;

  return (
    <Grid templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }} gap={ 4 } data-token-markets>
      <StatTile label="Price" isLoading={ tokenQuery.isPlaceholderData }>{ formatPrice(data?.exchange_rate) ?? '—' }</StatTile>
      <StatTile label="Market cap" isLoading={ tokenQuery.isPlaceholderData }>{ formatMoney(data?.circulating_market_cap) ?? '—' }</StatTile>
      <StatTile label="Volume (24h)" isLoading={ tokenQuery.isPlaceholderData }>{ formatMoney(data?.volume_24h) ?? '—' }</StatTile>
      <StatTile label="Holders" isLoading={ tokenQuery.isPlaceholderData }>
        { formatHolders(data?.holders_count, data?.circulating_market_cap, data?.volume_24h) ?? '—' }
      </StatTile>
    </Grid>
  );
};

export default TokenMarkets;
