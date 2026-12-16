import { useRouter } from 'next/router';
import React from 'react';

import useIsMounted from 'lib/hooks/useIsMounted';
import getQueryParamString from 'lib/router/getQueryParamString';
import { DEPOSIT } from 'stubs/deposits';
import { generateListStub } from 'stubs/utils';
import AddressListCard from 'ui/address/AddressListCard';
import BeaconChainDepositsTable from 'ui/deposits/beaconChain/BeaconChainDepositsTable';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';

type Props = {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
};
const AddressDeposits = ({ shouldRender = true, isQueryEnabled = true }: Props) => {
  const router = useRouter();
  const isMounted = useIsMounted();

  const hash = getQueryParamString(router.query.hash);

  const { data, isPlaceholderData, isError, pagination } = useQueryWithPages({
    resourceName: 'general:address_deposits',
    pathParams: { hash },
    options: {
      enabled: isQueryEnabled,
      placeholderData: generateListStub<'general:address_deposits'>(DEPOSIT, 50, { next_page_params: {
        index: 5,
        items_count: 50,
      } }),
    },
  });

  if (!isMounted || !shouldRender) {
    return null;
  }

  const content = data?.items ? (
    <BeaconChainDepositsTable
      items={ data.items }
      view="address"
      top={ 0 }
      isLoading={ isPlaceholderData }
    />
  ) : null;

  return (
    <AddressListCard
      name="deposits"
      count={ data?.items.length }
      pagination={ pagination }
      isError={ isError }
    >
      { content }
    </AddressListCard>
  );
};

export default AddressDeposits;
