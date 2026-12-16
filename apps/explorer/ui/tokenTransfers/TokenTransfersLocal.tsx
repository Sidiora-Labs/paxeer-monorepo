import React from 'react';

import type { TokenType } from 'types/api/token';

import DataFetchAlert from 'ui/shared/DataFetchAlert';
import PopoverFilter from 'ui/shared/filters/PopoverFilter';
import TokenTypeFilter from 'ui/shared/filters/TokenTypeFilter';
import { EmptyState, TableCard } from 'ui/shared/scan';
import useTokenTransferPages, { getTokenTransferTitle } from 'ui/token/TokenTransfer/useTokenTransferPages';

import TokenTransfersTable from './TokenTransfersTable';
import useTokenTransfersQuery from './useTokenTransfersQuery';

const TokenTransfersLocal = () => {
  const { query, typeFilter, onTokenTypesChange } = useTokenTransfersQuery({ enabled: true });
  const { items = [], pagination, rowsToShow, onRowsChange } = useTokenTransferPages(query.data?.items, query.pagination, typeFilter.join(','));

  const filter = (
    <PopoverFilter
      contentProps={{ w: 'var(--chakra-spacing-48)', 'aria-label': 'Token transfer types',
        maxH: 'calc(100dvh - var(--chakra-spacing-8))', overflowY: 'auto', overscrollBehavior: 'contain' }}
      appliedFiltersNum={ typeFilter.length }
    >
      <TokenTypeFilter<TokenType> onChange={ onTokenTypesChange } defaultValue={ typeFilter } nftOnly={ false }/>
    </PopoverFilter>
  );

  if (query.isError) {
    return <DataFetchAlert/>;
  }

  return (
    <TableCard
      summary={ query.isPlaceholderData ? 'Loading transfers…' : getTokenTransferTitle(items.length) }
      actions={ filter }
      pagination={ pagination }
      pageSize={{ value: rowsToShow, onValueChange: onRowsChange, options: [ 25, 50 ], isLoading: query.isPlaceholderData }}
    >
      { items.length ? (
        <TokenTransfersTable items={ items } top={ 0 } isLoading={ query.isPlaceholderData }/>
      ) : (
        <EmptyState description={ typeFilter.length ? 'Try another token type.' : 'There are no token transfers.' }/>
      ) }
    </TableCard>
  );
};

export default TokenTransfersLocal;
