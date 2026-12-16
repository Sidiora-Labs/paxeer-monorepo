import { useRouter } from 'next/router';
import React from 'react';

import useIsMounted from 'lib/hooks/useIsMounted';
import getQueryParamString from 'lib/router/getQueryParamString';
import { EPOCH_REWARD_ITEM } from 'stubs/address';
import { generateListStub } from 'stubs/utils';
import AddressListCard from 'ui/address/AddressListCard';
import AddressEpochRewardsTable from 'ui/address/epochRewards/AddressEpochRewardsTable';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';

import AddressCsvExportLink from './AddressCsvExportLink';

type Props = {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
};

const AddressEpochRewards = ({ shouldRender = true, isQueryEnabled = true }: Props) => {
  const router = useRouter();
  const isMounted = useIsMounted();

  const hash = getQueryParamString(router.query.hash);

  const rewardsQuery = useQueryWithPages({
    resourceName: 'general:address_epoch_rewards',
    pathParams: {
      hash,
    },
    options: {
      enabled: isQueryEnabled && Boolean(hash),
      placeholderData: generateListStub<'general:address_epoch_rewards'>(EPOCH_REWARD_ITEM, 50, { next_page_params: {
        amount: '1',
        items_count: 50,
        type: 'voter',
        associated_account_address_hash: '1',
        epoch_number: 10355938,
      } }),
    },
  });

  if (!isMounted || !shouldRender) {
    return null;
  }

  const content = rewardsQuery.data?.items ? (
    <AddressEpochRewardsTable
      items={ rewardsQuery.data.items }
      top={ 0 }
      isLoading={ rewardsQuery.isPlaceholderData }
    />
  ) : null;

  return (
    <AddressListCard
      name="epoch rewards"
      count={ rewardsQuery.data?.items.length }
      pagination={ rewardsQuery.pagination }
      isError={ rewardsQuery.isError }
      actions={ (
        <AddressCsvExportLink
          address={ hash }
          isLoading={ rewardsQuery.pagination.isLoading }
          params={{ type: 'epoch-rewards' }}
          ml={{ lg: 'auto' }}
        />
      ) }
    >
      { content }
    </AddressListCard>
  );
};

export default AddressEpochRewards;
