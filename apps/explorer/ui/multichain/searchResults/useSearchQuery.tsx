import { useRouter } from 'next/router';
import React from 'react';

import useApiInfiniteQuery from 'lib/api/useApiInfiniteQuery';
import useApiQuery from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';

interface Props {
  chainId: string | undefined;
}

export default function useSearchQuery({ chainId }: Props) {
  const router = useRouter();
  const debouncedSearchTerm = getQueryParamString(router.query.q);
  const initialTerm = React.useRef(debouncedSearchTerm);
  const checkRedirect = getQueryParamString(router.query.redirect) === 'true';

  const checkRedirectQuery = useApiQuery('multichainAggregator:search_check_redirect', {
    // on search result page we check redirect only once on mount
    queryParams: { q: initialTerm.current },
    queryOptions: { enabled: Boolean(initialTerm.current) && checkRedirect },
  });

  const addressesQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_addresses',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const tokensQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_tokens',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const blockNumbersQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_block_numbers',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const blocksQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_blocks',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const nftsQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_nfts',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const transactionsQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_transactions',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const domainsQuery = useApiInfiniteQuery({
    resourceName: 'multichainAggregator:search_domains',
    queryParams: { q: debouncedSearchTerm, chain_id: chainId },
  });

  const queries = React.useMemo(() => ({
    addresses: addressesQuery,
    tokens: tokensQuery,
    blockNumbers: blockNumbersQuery,
    blocks: blocksQuery,
    nfts: nftsQuery,
    transactions: transactionsQuery,
    domains: domainsQuery,
  }), [ addressesQuery, tokensQuery, blockNumbersQuery, blocksQuery, nftsQuery, transactionsQuery, domainsQuery ]);

  return React.useMemo(() => ({
    debouncedSearchTerm,
    queries,
    checkRedirectQuery,
  }), [
    queries,
    debouncedSearchTerm,
    checkRedirectQuery,
  ]);
}
