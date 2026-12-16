import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import { ADDRESS_INFO } from 'stubs/address';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import { SummaryItem } from 'ui/shared/scan';

interface Props {
  hash: string;
}

const TokenInstanceCreatorAddress = ({ hash }: Props) => {
  const addressQuery = useApiQuery('general:address', {
    pathParams: { hash },
    queryOptions: {
      enabled: Boolean(hash),
      placeholderData: ADDRESS_INFO,
    },
  });

  if (addressQuery.isError) {
    return null;
  }

  if (!addressQuery.data?.creator_address_hash) {
    return null;
  }

  const creatorAddress = {
    hash: addressQuery.data.creator_address_hash,
    filecoin: {
      robust: addressQuery.data.creator_filecoin_robust_address,
    },
    is_contract: false,
    implementations: null,
  };

  return (
    <SummaryItem label={ <span title="Address that deployed this token contract">Creator</span> }>
      <AddressEntity
        address={ creatorAddress }
        isLoading={ addressQuery.isPlaceholderData }
      />
    </SummaryItem>
  );
};

export default TokenInstanceCreatorAddress;
