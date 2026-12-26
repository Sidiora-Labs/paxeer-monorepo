import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import { isNameFragment, matchNames, nameResult, paxNames } from 'lib/search/paxNames';

export default function useNameSearch(term: string, enabled = true) {
  const value = term.trim().toLowerCase();
  const partial = isNameFragment(value);
  const query = useApiQuery('bens:domains_lookup', {
    queryParams: {
      name: partial ? undefined : value,
      protocols: [ 'pax' ],
      only_active: true,
      page_size: partial ? 100 : undefined,
    },
    queryOptions: {
      enabled: Boolean(enabled && paxNames && /^[a-z0-9.[\]-]+$/.test(value) && !/^(?:0x[0-9a-f]+|\d+)$/.test(value)),
      gcTime: 0,
    },
  });

  const items = React.useMemo(() => {
    if (!enabled || !paxNames || !query.isSuccess || query.isFetching) {
      return [];
    }
    return matchNames(query.data.items, value).filter(item => item.active !== false).map(nameResult);
  }, [ enabled, query.isSuccess, query.isFetching, query.data, value ]);

  return {
    items,
    loading: query.isFetching,
    unavailable: query.isError && query.error.status !== 404,
  };
}
