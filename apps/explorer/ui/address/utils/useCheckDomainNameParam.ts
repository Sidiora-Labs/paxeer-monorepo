import { useRouter } from 'next/router';
import React from 'react';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import { paxNames } from 'lib/search/paxNames';

const feature = config.features.nameServices;

export default function useCheckDomainNameParam(hashOrDomainName: string) {
  const router = useRouter();
  const redirect = /.\../.test(hashOrDomainName);
  const name = redirect ? hashOrDomainName : paxNames && getQueryParamString(router.query.resolved_name);
  const enabled = feature.isEnabled && feature.ens.isEnabled && Boolean(name);
  const lookup = useApiQuery('bens:domains_lookup', {
    queryParams: {
      name: name || undefined,
      protocols: feature.isEnabled && feature.ens.isEnabled ? feature.ens.protocols : undefined,
      only_active: false,
    },
    queryOptions: { enabled, gcTime: 0 },
  });
  const domain = enabled && lookup.isSuccess && !lookup.isFetching ? lookup.data.items[0] : undefined;
  const address = domain?.resolved_address?.hash;

  React.useEffect(() => {
    if (redirect && address) {
      const source = paxNames && domain?.active !== true ? { resolved_name: hashOrDomainName } : {};
      router.replace({ pathname: '/address/[hash]', query: { hash: address, ...source } });
    }
  }, [ address, domain?.active, hashOrDomainName, redirect, router ]);

  // A query parameter alone cannot establish that a name resolves here.
  return {
    isLoading: enabled && redirect && (lookup.isPending || lookup.isFetching || Boolean(address)),
    resolved: !redirect && domain?.protocol?.id === 'pax' && address?.toLowerCase() === hashOrDomainName.toLowerCase() ? domain : undefined,
  };
}
