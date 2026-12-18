import { Box } from '@chakra-ui/react';
import { omit } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';

import type { TokenType } from 'types/api/token';
import type { TokensSortingValue, TokensSortingField, TokensSorting } from 'types/api/tokens';

import config from 'configs/app';
import useDebounce from 'lib/hooks/useDebounce';
import getQueryParamString from 'lib/router/getQueryParamString';
import { getTokenTypes, isFungibleTokenType, NFT_TOKEN_TYPE_IDS } from 'lib/token/tokenTypes';
import { TOKEN_INFO_ERC_20 } from 'stubs/token';
import { generateListStub } from 'stubs/utils';
import TextAd from 'ui/shared/ad/TextAd';
import PopoverFilter from 'ui/shared/filters/PopoverFilter';
import type { TokenCategory } from 'ui/shared/filters/TokenCategoryFilter';
import TokenTypeFilter from 'ui/shared/filters/TokenTypeFilter';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { ScanSectionTabs, TitleRow } from 'ui/shared/scan';
import getSortParamsFromValue from 'ui/shared/sort/getSortParamsFromValue';
import getSortValueFromQuery from 'ui/shared/sort/getSortValueFromQuery';
import TokensList from 'ui/tokens/Tokens';
import TokensActionBar from 'ui/tokens/TokensActionBar';
import TokensBridgedChainsFilter from 'ui/tokens/TokensBridgedChainsFilter';
import { SORT_OPTIONS, getTokenFilterValue, getBridgedChainsFilterValue } from 'ui/tokens/utils';

const bridgedTokensFeature = config.features.bridgedTokens;

const TokensContent = () => {
  const router = useRouter();

  const tab = getQueryParamString(router.query.tab);
  const q = getQueryParamString(router.query.q);

  const [ searchTerm, setSearchTerm ] = React.useState<string>(q ?? '');
  const [ sort, setSort ] = React.useState<TokensSortingValue>(getSortValueFromQuery<TokensSortingValue>(router.query, SORT_OPTIONS) ?? 'default');
  const tokenTypes = React.useMemo(() => getTokenFilterValue(router.query.type), [ router.query.type ]);
  const bridgeChains = React.useMemo(() => getBridgedChainsFilterValue(router.query.chain_ids), [ router.query.chain_ids ]);

  const debouncedSearchTerm = useDebounce(searchTerm, 300);

  const tokensQuery = useQueryWithPages({
    resourceName: tab === 'bridged' ? 'general:tokens_bridged' : 'general:tokens',
    filters: tab === 'bridged' ? { q: debouncedSearchTerm, chain_ids: bridgeChains } : { q: debouncedSearchTerm, type: tokenTypes },
    sorting: getSortParamsFromValue<TokensSortingValue, TokensSortingField, TokensSorting['order']>(sort),
    options: {
      placeholderData: generateListStub<'general:tokens'>(
        TOKEN_INFO_ERC_20,
        50,
        {
          next_page_params: {
            holders_count: 81528,
            items_count: 50,
            name: '',
            market_cap: null,
          },
        },
      ),
    },
  });

  const handleSearchTermChange = React.useCallback((value: string) => {
    tab === 'bridged' ?
      tokensQuery.onFilterChange({ q: value, chain_ids: bridgeChains }) :
      tokensQuery.onFilterChange({ q: value, type: tokenTypes });
    setSearchTerm(value);
  }, [ bridgeChains, tab, tokenTypes, tokensQuery ]);

  const handleTokenTypesChange = React.useCallback((value: Array<TokenType>) => {
    tokensQuery.onFilterChange({ q: debouncedSearchTerm, type: value });
  }, [ debouncedSearchTerm, tokensQuery ]);

  const handleBridgeChainsChange = React.useCallback((value: Array<string>) => {
    tokensQuery.onFilterChange({ q: debouncedSearchTerm, chain_ids: value });
  }, [ debouncedSearchTerm, tokensQuery ]);

  const handleSortChange = React.useCallback((value: TokensSortingValue) => {
    setSort(value);
    tokensQuery.onSortingChange(getSortParamsFromValue(value));
  }, [ tokensQuery ]);

  const fungibleTypes = React.useMemo(() => Object.keys(getTokenTypes(false)).filter(isFungibleTokenType), []);
  const category: TokenCategory | undefined = (() => {
    if (tab === 'bridged') {
      return 'bridged';
    }
    if (!tokenTypes?.length) {
      return 'all';
    }
    if (tokenTypes.length === fungibleTypes.length && tokenTypes.every((type) => fungibleTypes.includes(type))) {
      return 'fungible';
    }
    if (tokenTypes.length === NFT_TOKEN_TYPE_IDS.length && tokenTypes.every((type) => NFT_TOKEN_TYPE_IDS.some((nftType) => nftType === type))) {
      return 'nft';
    }
    return undefined;
  })();

  const handleCategoryChange = React.useCallback((value: string) => {
    let types: Array<TokenType> = [];
    if (value === 'fungible') {
      types = fungibleTypes;
    } else if (value === 'nft') {
      types = NFT_TOKEN_TYPE_IDS;
    }
    if (value === 'bridged' || tab === 'bridged') {
      router.push({ pathname: '/tokens', query: {
        ...omit(router.query, [ 'type', 'chain_ids', 'page', 'next_page_params' ]),
        tab: value === 'bridged' ? 'bridged' : 'all',
        ...(types.length ? { type: types.join(',') } : {}),
        q: searchTerm || undefined,
      } }, undefined, { shallow: true });
      return;
    }
    handleTokenTypesChange(types);
  }, [ fungibleTypes, handleTokenTypesChange, router, searchTerm, tab ]);

  const filter = tab === 'bridged' ? (
    <PopoverFilter
      contentProps={{
        maxW: 'var(--chakra-spacing-80)',
        maxH: 'min(var(--available-height), calc(100dvh - var(--chakra-spacing-8)))',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
      }}
      appliedFiltersNum={ bridgeChains?.length }
    >
      <TokensBridgedChainsFilter onChange={ handleBridgeChainsChange } defaultValue={ bridgeChains }/>
    </PopoverFilter>
  ) : (
    <PopoverFilter
      contentProps={{
        w: 'var(--chakra-spacing-40\\.5)',
        maxH: 'min(var(--available-height), calc(100dvh - var(--chakra-spacing-8)))',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
      }}
      appliedFiltersNum={ tokenTypes?.length }
    >
      <TokenTypeFilter<TokenType> key={ tokenTypes?.join(',') } onChange={ handleTokenTypesChange } defaultValue={ tokenTypes } nftOnly={ false }/>
    </PopoverFilter>
  );

  const actions = (
    <TokensActionBar
      key={ tab }
      filter={ filter }
      searchTerm={ searchTerm }
      onSearchChange={ handleSearchTermChange }
      sort={ sort }
      onSortChange={ handleSortChange }
    />
  );

  const description = (() => {
    if (!bridgedTokensFeature.isEnabled) {
      return null;
    }

    const bridgesListText = bridgedTokensFeature.bridges.map((item, index, array) => {
      return item.title + (index < array.length - 2 ? ', ' : '') + (index === array.length - 2 ? ' and ' : '');
    });

    return (
      <Box textStyle="sm" mb={ 4 } mt={ 1 } whiteSpace="pre-wrap" flexWrap="wrap">
        List of the tokens bridged through { bridgesListText } extensions
      </Box>
    );
  })();

  const renderList = (hasActiveFilters: boolean, listDescription?: React.ReactNode) => (
    <TokensList
      query={ tokensQuery }
      listKey={ JSON.stringify([ tab, debouncedSearchTerm, tokenTypes, bridgeChains, sort ]) }
      sort={ sort }
      onSortChange={ handleSortChange }
      hasActiveFilters={ hasActiveFilters }
      description={ listDescription }
      actions={ actions }
    />
  );

  return (
    <>
      <TitleRow kind="Tokens"/>
      <Box mt={ 8 } mb={ 3 } role="group" aria-label="Token category">
        <ScanSectionTabs
          panelId="tokens-results"
          items={ [
            { id: 'all', title: 'All' },
            { id: 'fungible', title: 'Fungible' },
            { id: 'nft', title: 'NFT' },
            { id: 'bridged', title: 'Bridged', disabled: !bridgedTokensFeature.isEnabled },
          ] }
          value={ category ?? '' }
          onValueChange={ handleCategoryChange }
        />
      </Box>
      <Box id="tokens-results" role="tabpanel" aria-label="Tokens">
        { renderList(Boolean(searchTerm || tokenTypes?.length || bridgeChains?.length), tab === 'bridged' ? description : undefined) }
      </Box>
      <TextAd mt={ 4 }/>
    </>
  );
};

const Tokens = () => {
  const router = useRouter();
  return <TokensContent key={ getQueryParamString(router.query.tab) === 'bridged' ? 'bridged' : 'all' }/>;
};

export default Tokens;
