import React from 'react';

import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import BeaconChainWithdrawalsTable from 'ui/withdrawals/beaconChain/BeaconChainWithdrawalsTable';

import BlockListCard from './BlockListCard';

type Props = {
  blockWithdrawalsQuery: QueryWithPagesResult<'general:block_withdrawals'>;
  itemsCount?: number;
};

const BlockWithdrawals = ({ blockWithdrawalsQuery, itemsCount }: Props) => (
  <BlockListCard
    items={ blockWithdrawalsQuery.data?.items ?? [] }
    pagination={ blockWithdrawalsQuery.pagination }
    isError={ blockWithdrawalsQuery.isError }
    total={ itemsCount }
    name="withdrawals"
    emptyText="There are no withdrawals for this block."
  >
    { (rows) => <BeaconChainWithdrawalsTable items={ rows } isLoading={ blockWithdrawalsQuery.isPlaceholderData } top={ 0 } view="block"/> }
  </BlockListCard>
);

export default React.memo(BlockWithdrawals);
