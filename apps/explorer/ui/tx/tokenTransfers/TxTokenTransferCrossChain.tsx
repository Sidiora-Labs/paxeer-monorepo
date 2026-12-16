import React from 'react';

import TokenTransfersCrossChainTable from 'ui/crossChain/transfers/TokenTransfersCrossChainTable';
import DataListDisplay from 'ui/shared/DataListDisplay';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';

import type { TxQuery } from '../useTxQuery';

interface Props {
  txQuery: TxQuery;
  crossChainQuery: QueryWithPagesResult<'interchainIndexer:tx_transfers'>;
  isLoading?: boolean;
  tableTop?: number;
}

const TxTokenTransferCrossChain = ({ txQuery, crossChainQuery, isLoading, tableTop }: Props) => {
  const content = crossChainQuery.data?.items ? (
    <TokenTransfersCrossChainTable
      data={ crossChainQuery.data.items }
      isLoading={ isLoading || crossChainQuery.isPlaceholderData }
      top={ tableTop }
    />
  ) : null;

  return (
    <DataListDisplay
      isError={ txQuery.isError || crossChainQuery.isError }
      itemsNum={ crossChainQuery.data?.items.length }
      emptyText="There are no cross-chain token transfers."
      emptyStateProps={{
        term: 'token transfer',
      }}
    >
      { content }
    </DataListDisplay>
  );
};

export default React.memo(TxTokenTransferCrossChain);
