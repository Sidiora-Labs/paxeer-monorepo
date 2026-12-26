import React from 'react';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { isPaxName } from 'lib/search/displayName';

import useAccount from './useAccount';

const feature = config.features.nameServices;

export default function useAccountWithDomain(isEnabled: boolean) {
  const { address, isConnecting } = useAccount();

  const isQueryEnabled = feature.isEnabled && feature.ens.isEnabled && Boolean(address) && Boolean(isEnabled);

  const domainQuery = useApiQuery('bens:address_domain', {
    pathParams: {
      address,
    },
    queryParams: {
      protocols: feature.isEnabled && feature.ens.isEnabled ? feature.ens.protocols : undefined,
    },
    queryOptions: {
      enabled: isQueryEnabled,
      gcTime: 0,
    },
  });

  const record = isQueryEnabled ? domainQuery.data?.domain : undefined;
  const domain = record && (!isPaxName(record.name) || record.active === true) ? record.name : undefined;
  return React.useMemo(() => {
    return {
      address: isEnabled ? address : undefined,
      domain,
      isLoading: (isQueryEnabled && domainQuery.isLoading) || isConnecting,
    };
  }, [ address, domain, domainQuery.isLoading, isEnabled, isQueryEnabled, isConnecting ]);
}
