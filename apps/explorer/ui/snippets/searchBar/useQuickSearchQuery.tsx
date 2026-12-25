import React from 'react';

import config from 'configs/app';
import multichainConfig from 'configs/multichain';
import { isBech32Address, fromBech32Address } from 'lib/address/bech32';
import { matchesRegistrySearch, mergeRegistrySearchResults } from 'lib/address/registry';
import useIncipioPools from 'lib/address/useIncipioPools';
import useApiQuery from 'lib/api/useApiQuery';
import useDebounce from 'lib/hooks/useDebounce';
import { getExternalSearchItem } from 'lib/search/externalSearch';

import useSearchMultichain from './useSearchMultichain';

export default function useQuickSearchQuery(initialValue = '') {
  const [ searchTerm, setSearchTerm ] = React.useState(initialValue);
  const poolSnapshot = useIncipioPools();

  const debouncedSearchTerm = useDebounce(searchTerm, 300);

  const isMultichain = React.useMemo(() => {
    return Boolean(multichainConfig());
  }, []);

  const mainQuery = useApiQuery('general:quick_search', {
    queryParams: { q: isBech32Address(debouncedSearchTerm) ? fromBech32Address(debouncedSearchTerm) : debouncedSearchTerm },
    queryOptions: {
      enabled: debouncedSearchTerm.trim().length > 0 && !isMultichain,
    },
  });

  const multichainQuery = useSearchMultichain({ searchTerm: debouncedSearchTerm, enabled: isMultichain });

  const redirectCheckQuery = useApiQuery('general:search_check_redirect', {
    // on pages with regular search bar we check redirect on every search term change
    // in order to prepend its result to suggest list since this resource is much faster than regular search
    queryParams: { q: debouncedSearchTerm },
    queryOptions: { enabled: Boolean(debouncedSearchTerm) && !isMultichain },
  });

  const zetaChainCCTXQuery = useApiQuery('zetachain:transactions', {
    queryParams: {
      hash: debouncedSearchTerm,
      limit: 10,
      offset: 0,
      direction: 'DESC',
    },
    queryOptions: { enabled: debouncedSearchTerm.trim().length > 0 && config.features.zetachain.isEnabled },
  });

  const query = isMultichain ? multichainQuery : mainQuery;
  const registryQuery = React.useMemo(() => {
    if (!query.data || query.isPlaceholderData || query.isError || matchesRegistrySearch(debouncedSearchTerm).length === 0) return query;
    return { ...query, data: mergeRegistrySearchResults(query.data, debouncedSearchTerm, 5) };
    // the pool list can grow while the page is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ debouncedSearchTerm, poolSnapshot, query ]);

  return React.useMemo(() => ({
    searchTerm,
    debouncedSearchTerm,
    handleSearchTermChange: setSearchTerm,
    query: registryQuery,
    redirectCheckQuery,
    externalSearchItem: getExternalSearchItem(debouncedSearchTerm),
    zetaChainCCTXQuery,
  }), [ debouncedSearchTerm, redirectCheckQuery, registryQuery, searchTerm, zetaChainCCTXQuery ]);
}
