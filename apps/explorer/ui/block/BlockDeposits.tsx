import React from 'react';

import BeaconChainDepositsTable from 'ui/deposits/beaconChain/BeaconChainDepositsTable';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';

import BlockListCard from './BlockListCard';

type Props = {
  blockDepositsQuery: QueryWithPagesResult<'general:block_deposits'>;
  itemsCount?: number;
};

const BlockDeposits = ({ blockDepositsQuery, itemsCount }: Props) => (
  <BlockListCard
    items={ blockDepositsQuery.data?.items ?? [] }
    pagination={ blockDepositsQuery.pagination }
    isError={ blockDepositsQuery.isError }
    total={ itemsCount }
    name="deposits"
    emptyText="There are no deposits for this block."
  >
    { (rows) => <BeaconChainDepositsTable items={ rows } isLoading={ blockDepositsQuery.isPlaceholderData } top={ 0 } view="block"/> }
  </BlockListCard>
);

export default React.memo(BlockDeposits);
