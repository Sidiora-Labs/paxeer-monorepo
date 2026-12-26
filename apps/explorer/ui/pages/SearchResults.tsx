import { Stack } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import type { FormEvent } from 'react';
import React from 'react';

import { SEARCH_RESULT_TYPES } from 'types/api/search';
import type { SearchResultItem } from 'types/client/search';

import config from 'configs/app';
import getQueryParamString from 'lib/router/getQueryParamString';
import removeQueryParam from 'lib/router/removeQueryParam';
import { isPaxName } from 'lib/search/displayName';
import { paxNames, withoutUnverifiedNames } from 'lib/search/paxNames';
import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import * as regexp from 'toolkit/utils/regexp';
import useMarketplaceApps from 'ui/marketplace/useMarketplaceApps';
import SearchResultsInput from 'ui/searchResults/SearchResultsInput';
import SearchResultsTable from 'ui/searchResults/SearchResultsTable';
import AppErrorBoundary from 'ui/shared/AppError/AppErrorBoundary';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import DomainName from 'ui/shared/entities/ens/DomainName';
import IconSvg from 'ui/shared/IconSvg';
import * as Layout from 'ui/shared/layout/components';
import { EmptyState, Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import ExternalSearchItem from 'ui/shared/search/ExternalSearchItem';
import type { SearchResultAppItem } from 'ui/shared/search/utils';
import useInitialLoadingReady from 'ui/shared/useInitialLoadingReady';
import HeaderAlert from 'ui/snippets/header/HeaderAlert';
import HeaderDesktop from 'ui/snippets/header/HeaderDesktop';
import HeaderMobile from 'ui/snippets/header/HeaderMobile';
import SearchBarSuggestBlockCountdown from 'ui/snippets/searchBar/SearchBarSuggest/SearchBarSuggestBlockCountdown';
import useNameSearch from 'ui/snippets/searchBar/useNameSearch';
import useSearchQuery from 'ui/snippets/searchBar/useSearchQuery';

const nameServicesFeature = config.features.nameServices;

const SearchResultsPageContent = () => {
  const router = useRouter();
  const withRedirectCheck = getQueryParamString(router.query.redirect) === 'true';
  const {
    query,
    redirectCheckQuery,
    searchTerm,
    debouncedSearchTerm,
    handleSearchTermChange,
    zetaChainCCTXQuery,
    externalSearchItem,
  } = useSearchQuery(withRedirectCheck);
  const { data, isError, isPlaceholderData, pagination } = query;
  const [ showContent, setShowContent ] = React.useState(!withRedirectCheck);

  const names = useNameSearch(debouncedSearchTerm, pagination.page === 1);
  const marketplaceApps = useMarketplaceApps(debouncedSearchTerm);

  const handleNavigateToResults = React.useCallback((searchTerm: string) => {
    handleSearchTermChange(searchTerm);
  }, [ handleSearchTermChange ]);

  React.useEffect(() => {
    if (showContent) {
      return;
    }

    if (!debouncedSearchTerm) {
      setShowContent(true);
      return;
    }

    if (redirectCheckQuery.data?.redirect && redirectCheckQuery.data.parameter) {
      switch (redirectCheckQuery.data.type) {
        case 'block': {
          router.replace({ pathname: '/block/[height_or_hash]', query: { height_or_hash: redirectCheckQuery.data.parameter } });
          return;
        }
        case 'address': {
          router.replace({ pathname: '/address/[hash]', query: { hash: redirectCheckQuery.data.parameter } });
          return;
        }
        case 'transaction': {
          router.replace({ pathname: '/tx/[hash]', query: { hash: redirectCheckQuery.data.parameter } });
          return;
        }
        case 'user_operation': {
          if (config.features.userOps.isEnabled) {
            router.replace({ pathname: '/op/[hash]', query: { hash: redirectCheckQuery.data.parameter } });
            return;
          }
          break;
        }
        case 'blob': {
          if (config.features.dataAvailability.isEnabled) {
            router.replace({ pathname: '/blobs/[hash]', query: { hash: redirectCheckQuery.data.parameter } });
            return;
          }
          break;
        }
        case 'ens_domain': {
          const feature = config.features.nameServices;
          if (feature.isEnabled && feature.ens.isEnabled) {
            router.replace({ pathname: '/name-services/domains/[name]', query: { name: redirectCheckQuery.data.parameter } });
            return;
          }
          break;
        }
      }
    }

    if (!redirectCheckQuery.isPending) {
      setShowContent(true);
      removeQueryParam(router, 'redirect');
    }
  }, [ redirectCheckQuery, router, debouncedSearchTerm, showContent ]);

  const handleSubmit = React.useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  }, [ ]);

  const hasQuery = Boolean(debouncedSearchTerm.trim());
  const isLoading = hasQuery && (marketplaceApps.isPlaceholderData || isPlaceholderData);
  const isInitialContentReady = useInitialLoadingReady(isLoading);

  const displayedItems: Array<SearchResultItem | SearchResultAppItem> = React.useMemo(() => {
    const apiData = withoutUnverifiedNames(data?.items || []).filter((item) => {
      if (!SEARCH_RESULT_TYPES[item.type]) {
        return false;
      }
      if (!config.features.userOps.isEnabled && item.type === 'user_operation') {
        return false;
      }
      if (!config.features.dataAvailability.isEnabled && item.type === 'blob') {
        return false;
      }
      if ((!nameServicesFeature.isEnabled || !nameServicesFeature.ens.isEnabled) && item.type === 'ens_domain') {
        return false;
      }
      if (!config.features.tac.isEnabled && item.type === 'tac_operation') {
        return false;
      }
      return true;
    });

    const futureBlockItem = !isPlaceholderData &&
      pagination.page === 1 &&
      !data?.next_page_params &&
      apiData.length > 0 &&
      !apiData.some(({ type }) => type === 'block') &&
      regexp.BLOCK_HEIGHT.test(debouncedSearchTerm) ?
      {
        type: 'block' as const,
        block_type: 'block' as const,
        block_number: debouncedSearchTerm,
        block_hash: '',
        timestamp: undefined,
      } : undefined;

    return [
      ...(pagination.page === 1 && !isLoading ? marketplaceApps.displayedApps.map((item) => ({ type: 'app' as const, app: item })) : []),
      ...(
        config.features.zetachain.isEnabled &&
        pagination.page === 1 &&
        !isLoading &&
        zetaChainCCTXQuery.data ?
          zetaChainCCTXQuery.data.items.map((item) => ({ type: 'zetaChainCCTX' as const, cctx: item })) : []),
      futureBlockItem,
      ...names.items,
      ...apiData,
    ].filter(Boolean);
  }, [
    names.items,
    data?.items,
    data?.next_page_params,
    isPlaceholderData,
    pagination.page,
    debouncedSearchTerm,
    marketplaceApps.displayedApps,
    isLoading,
    zetaChainCCTXQuery.data,
  ]);

  const fallback = regexp.BLOCK_HEIGHT.test(debouncedSearchTerm) ? <SearchBarSuggestBlockCountdown blockHeight={ debouncedSearchTerm }/> :
    'Check the spelling or try a different address, transaction hash, block or token.';

  const content = (() => {
    if (!hasQuery) {
      return <EmptyState title="Start a search" description="Enter an address, transaction hash, block or token in the search bar."/>;
    }
    if (displayedItems.length) {
      return (
        <SearchResultsTable
          key={ debouncedSearchTerm }
          items={ displayedItems }
          searchTerm={ debouncedSearchTerm }
          pagination={ pagination }
          isLoading={ isLoading }
        />
      );
    }
    if (names.loading) {
      return <ContentLoader text="Searching names..."/>;
    }
    if (names.unavailable) {
      return <p role="alert">Name service is temporarily unavailable.</p>;
    }
    return (
      <TableCard summary="Found 0 matching results" pagination={ pagination.isVisible ? pagination : undefined }>
        <EmptyState description={ externalSearchItem ? <ExternalSearchItem item={ externalSearchItem }/> : fallback }/>
      </TableCard>
    );
  })();

  const renderSearchBar = React.useCallback(() => {
    return (
      <SearchResultsInput
        searchTerm={ searchTerm }
        handleSubmit={ handleSubmit }
        handleSearchTermChange={ handleSearchTermChange }
      />
    );
  }, [ handleSearchTermChange, handleSubmit, searchTerm ]);

  const pageContent = !showContent || !isInitialContentReady ? <ContentLoader/> : (
    <Stack gap={ 4 } minW={ 0 }>
      <TitleRow
        kind="Search results"
        subject={ paxNames && isPaxName(debouncedSearchTerm) ? <DomainName name={ debouncedSearchTerm }/> : debouncedSearchTerm }
        icon={ <IconSvg name="search" boxSize={ 6 }/> }
      />
      { isError ? <DataFetchAlert/> : content }
      <Footnote>Search results are grouped by the kind of entry that matches your query.</Footnote>
    </Stack>
  );

  return (
    <>
      <HeaderMobile onGoToSearchResults={ handleNavigateToResults }/>
      <Layout.MainArea>
        <Layout.SideBar/>
        <Layout.MainColumn>
          <HeaderAlert/>
          <HeaderDesktop renderSearchBar={ renderSearchBar }/>
          <AppErrorBoundary>
            <Layout.Content flexGrow={ 0 }>
              { pageContent }
            </Layout.Content>
          </AppErrorBoundary>
        </Layout.MainColumn>
      </Layout.MainArea>
      { showContent && isInitialContentReady && <Layout.Footer/> }
    </>
  );
};

export default React.memo(SearchResultsPageContent);
