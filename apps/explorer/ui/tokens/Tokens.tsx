import { Box } from '@chakra-ui/react';
import React from 'react';

import type { TokenInfo } from 'types/api/token';
import type { TokensSortingValue } from 'types/api/tokens';
import type { AggregatedTokenInfo } from 'types/client/multichainAggregator';

import getItemIndex from 'lib/getItemIndex';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, formatScanTableCount, TableCard } from 'ui/shared/scan';
import useTokenTransferPages from 'ui/token/TokenTransfer/useTokenTransferPages';

import TokensTable from './TokensTable';

interface Props {
  query: QueryWithPagesResult<'general:tokens'> | QueryWithPagesResult<'general:tokens_bridged'> | QueryWithPagesResult<'multichainAggregator:tokens'>;
  onSortChange?: (value: TokensSortingValue) => void;
  sort?: TokensSortingValue;
  actionBar?: React.ReactNode;
  hasActiveFilters: boolean;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  listKey?: string;
  coinPrice?: string | null;
}

const countReputableTokens = (items: Array<TokenInfo | AggregatedTokenInfo>) =>
  items.filter((item) => item.reputation !== 'scam').length;

const Tokens = ({
  query,
  onSortChange,
  sort,
  actionBar,
  description,
  hasActiveFilters,
  actions,
  listKey,
  coinPrice,
}: Props) => {

  const { isError, isPlaceholderData, data, pagination: paginationParams } = query;

  const { items = [], pagination, rowsToShow, onRowsChange, offset } =
    useTokenTransferPages<TokenInfo | AggregatedTokenInfo>(data?.items, paginationParams, listKey);

  if (isError) {
    return <DataFetchAlert/>;
  }

  const allItems = data?.items ?? [];
  const title = formatScanTableCount({
    kind: paginationParams.hasNextPage ? 'more_than' : 'total',
    value: allItems.length === 0 ? 0 : getItemIndex(allItems.length - 1, paginationParams.page),
    itemsName: 'token contracts',
  });

  const note = allItems.length > 0 ?
    `Showing ${ countReputableTokens(items).toLocaleString() } tokens not flagged as scams` :
    undefined;

  return (
    <Box data-list-page>
      <TableCard
        historical={ !isPlaceholderData && !hasActiveFilters }
        summary={ isPlaceholderData ? 'Loading tokens…' : title }
        note={ !isPlaceholderData && note }
        actions={ actions }
        pagination={ pagination }
        pageSize={{ value: rowsToShow, options: [ 25, 50 ], onValueChange: onRowsChange, isLoading: isPlaceholderData }}
      >
        { actionBar }
        { description }
        { items.length ? (
          <TokensTable
            items={ items }
            offset={ offset }
            page={ paginationParams.page }
            isLoading={ isPlaceholderData }
            setSorting={ onSortChange }
            sorting={ sort }
            coinPrice={ coinPrice }
          />
        ) : <EmptyState description={ hasActiveFilters ? 'Try another token name, symbol or filter.' : 'There are no tokens.' }/> }
      </TableCard>
      <Box mt={ 4 }><Footnote>Tokens are assets issued by smart contracts on the network.</Footnote></Box>
    </Box>
  );
};

export default Tokens;
