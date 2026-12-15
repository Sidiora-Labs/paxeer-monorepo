import React from 'react';

import InternalTxsTable from 'ui/internalTxs/InternalTxsTable';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';

import BlockListCard from './BlockListCard';

interface Props {
  query: QueryWithPagesResult<'general:block_internal_txs'>;
  itemsCount?: number;
  top?: number;
}

const BlockInternalTxs = ({ query, itemsCount, top }: Props) => (
  <BlockListCard
    items={ query.data?.items ?? [] }
    pagination={ query.pagination }
    isError={ query.isError }
    total={ itemsCount }
    name="internal transactions"
    emptyText="There are no internal transactions."
  >
    { (rows) => <InternalTxsTable data={ rows } isLoading={ query.isPlaceholderData } top={ top } showBlockInfo={ false }/> }
  </BlockListCard>
);

export default React.memo(BlockInternalTxs);
