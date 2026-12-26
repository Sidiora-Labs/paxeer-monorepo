import { Box, Flex, Text } from '@chakra-ui/react';
import type { UseQueryResult } from '@tanstack/react-query';
import { debounce } from 'es-toolkit';
import React from 'react';

import type { ListCctxsResponse } from '@blockscout/zetachain-cctx-types';
import type { QuickSearchResultItem } from 'types/client/search';

import config from 'configs/app';
import multichainConfig from 'configs/multichain';
import type { ResourceError } from 'lib/api/resources';
import { useSettingsContext } from 'lib/contexts/settings';
import useIsMobile from 'lib/hooks/useIsMobile';
import type { ExternalSearchItem as ExternalSearchItemType } from 'lib/search/externalSearch';
import { paxNames, withoutUnverifiedNames } from 'lib/search/paxNames';
import { Button } from 'toolkit/chakra/button';
import AdaptiveTabs from 'toolkit/components/AdaptiveTabs/AdaptiveTabs';
import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import { missingBlockResult } from 'ui/block/blockHeight';
import useLatestBlockQuery from 'ui/block/useLatestBlockQuery';
import useMarketplaceApps from 'ui/marketplace/useMarketplaceApps';
import ExternalSearchItem from 'ui/shared/search/ExternalSearchItem';
import type { ApiCategory, Category, ItemsCategoriesMap } from 'ui/shared/search/utils';
import { getItemCategory, searchCategories } from 'ui/shared/search/utils';

import type { Filter } from '../SearchFilter';
import useNameSearch from '../useNameSearch';
import type { useSearchAssistant } from '../useSearchQuery';
import SearchBarSuggestApp from './SearchBarSuggestApp';
import SearchBarSuggestBlockCountdown from './SearchBarSuggestBlockCountdown';
import SearchBarSuggestItem from './SearchBarSuggestItem';
import SearchBarSuggestZetaChainCCTX from './SearchBarSuggestZetaChainCCTX';

const FILTER_LABELS: Partial<Record<Filter, string>> = { metadata_tag: 'NAME TAGS', public_tag: 'LABELS' };
const TABS_HEIGHT = 52;
const PROMPT_ORDER: Array<Category> = [ 'transaction', 'address', 'block', 'token', 'app' ];
const PROMPT_CATEGORY: Partial<Record<Category, ApiCategory>> = {
  nft: 'token', confidential_token: 'token', public_tag: 'address', cluster: 'address',
  user_operation: 'transaction', tac_operation: 'transaction',
};
const PROMPT_LABELS: Partial<Record<Category, string>> = {
  transaction: 'TRANSACTIONS', address: 'ADDRESSES', block: 'BLOCKS', token: 'TOKENS', app: 'APPS',
};
interface Props {
  assistant?: ReturnType<typeof useSearchAssistant>;
  query: UseQueryResult<Array<QuickSearchResultItem>, ResourceError<unknown>>;
  zetaChainCCTXQuery: UseQueryResult<ListCctxsResponse, ResourceError<unknown>>;
  externalSearchItem: ExternalSearchItemType;
  searchTerm: string;
  onItemClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  category?: Category;
  filter?: Filter;
}

const SearchBarSuggest = ({ query, zetaChainCCTXQuery, externalSearchItem, searchTerm, onItemClick, category, filter = 'all', assistant }: Props) => {
  const isMobile = useIsMobile();
  const disclosureId = React.useId();

  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const marketplaceApps = useMarketplaceApps(searchTerm);
  const names = useNameSearch(searchTerm, filter === 'all' && (!category || category === 'domain'));
  const settingsContext = useSettingsContext();

  const categoriesRefs = React.useRef(new Map<Category, HTMLParagraphElement>());

  const [ currentTab, setCurrentTab ] = React.useState<Category | undefined>(undefined);
  const showAssistant = config.features.assistant.isEnabled && assistant && Boolean(assistant.canAsk || assistant.answer || assistant.error);

  const visibleCategories = React.useMemo(() => {
    const categories = category ? searchCategories.filter((cat) => cat.id === category) : searchCategories;
    const mapped = categories.map(cat => ({ ...cat, title: PROMPT_LABELS[PROMPT_CATEGORY[cat.id] ?? cat.id] ?? cat.title.toUpperCase() }));
    if (!config.features.marketplace.isEnabled) {
      return mapped;
    }
    const rank = (id: Category) => PROMPT_ORDER.includes(id) ? PROMPT_ORDER.indexOf(id) : PROMPT_ORDER.length;
    return mapped.sort((a, b) => rank(a.id) - rank(b.id));
  }, [ category ]);

  const handleScroll = React.useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const headings: Array<{ id: Category; element: HTMLParagraphElement }> = [];
    visibleCategories.forEach(({ id }) => {
      const element = categoriesRefs.current.get(id);
      if (element instanceof HTMLParagraphElement && element.isConnected) {
        headings.push({ id, element });
      }
    });
    const lastCategory = headings[headings.length - 1];
    if (!lastCategory) {
      return;
    }
    const topLimit = container.getBoundingClientRect().y + TABS_HEIGHT;
    if (lastCategory.element.getBoundingClientRect().y <= topLimit) {
      setCurrentTab(lastCategory.id);
      return;
    }
    for (let i = 0; i < headings.length - 1; i++) {
      if (headings[i].element.getBoundingClientRect().y <= topLimit && headings[i + 1].element.getBoundingClientRect().y > topLimit) {
        setCurrentTab(headings[i].id);
        break;
      }
    }
  }, [ visibleCategories ]);

  const debouncedHandleScroll = React.useMemo(() => debounce(handleScroll, 300), [ handleScroll ]);

  React.useEffect(() => () => debouncedHandleScroll.cancel(), [ debouncedHandleScroll ]);

  const { height } = useLatestBlockQuery();
  const missingBlock = React.useMemo(() => filter === 'all' ?
    missingBlockResult(searchTerm, multichainConfig() ? undefined : height) : undefined, [ filter, height, searchTerm ]);

  const itemsGroups = React.useMemo(() => {
    if (!query.data && !zetaChainCCTXQuery.data?.items.length && !marketplaceApps.displayedApps) {
      return {};
    }

    const map: Partial<ItemsCategoriesMap> = {};

    const items = [ ...names.items, ...withoutUnverifiedNames(query.data ?? []) ];
    items.forEach(item => {
      const itemCategory = getItemCategory(item) as ApiCategory;
      if (filter === 'metadata_tag' && item.type !== 'metadata_tag') return;
      if (filter === 'address' && item.type !== 'address' && item.type !== 'contract') return;
      if (filter === 'public_tag' && item.type !== 'label') return;
      if (filter === 'token' && item.type !== 'token') return;
      const cat = category || filter === 'public_tag' ? itemCategory : PROMPT_CATEGORY[itemCategory] ?? itemCategory;
      if (cat) {
        if (cat in map) {
          map[cat]?.push(item);
        } else {
          map[cat] = [ item ];
        }
      }
    });

    if (filter === 'all' && marketplaceApps.displayedApps.length) {
      map.app = marketplaceApps.displayedApps;
    }

    if (filter === 'all' && zetaChainCCTXQuery.data?.items.length) {
      map.zetaChainCCTX = zetaChainCCTXQuery.data.items;
    }

    if (Object.keys(map).length > 0 && !map.block && typeof missingBlock === 'object') {
      map.block = [ missingBlock ];
    }

    return map;
  }, [ names.items, query.data, marketplaceApps.displayedApps, missingBlock, zetaChainCCTXQuery.data?.items, category, filter ]);

  React.useEffect(() => {
    const resultCategories = visibleCategories.filter(cat => itemsGroups[cat.id]);
    setCurrentTab(resultCategories[0]?.id);
  }, [ itemsGroups, visibleCategories ]);

  const handleTabsValueChange = React.useCallback(({ value }: { value: string }) => {
    setCurrentTab(value as Category);
    const container = scrollContainerRef.current;
    const targetElement = container?.querySelector(`[data-scroll-target="cat_${ value }"]`);

    if (container && targetElement) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetElement.getBoundingClientRect();
      const scrollTop = targetRect.top - containerRect.top + container.scrollTop;

      container.scrollTo({
        top: scrollTop,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  }, []);

  const categoryTabs = React.useMemo(() => {
    return visibleCategories.filter(cat => itemsGroups[cat.id]).map(cat => ({
      id: cat.id,
      value: cat.id,
      title: isMobile ? cat.tabTitle : cat.title,
      component: null,
    }));
  }, [ itemsGroups, isMobile, visibleCategories ]);

  const handleTabsFocusChange = React.useCallback(({ focusedValue }: { focusedValue: string | null }) => {
    if (focusedValue && focusedValue !== currentTab && categoryTabs.some(tab => tab.value === focusedValue)) {
      handleTabsValueChange({ value: focusedValue });
    }
  }, [ categoryTabs, currentTab, handleTabsValueChange ]);

  const content = (() => {
    if (query.isPending || marketplaceApps.isPlaceholderData || (config.features.zetachain.isEnabled && zetaChainCCTXQuery.isPending)) {
      return <ContentLoader text="We are searching, please wait... " fontSize="sm" maxW={ 'var(--chakra-spacing-62\\.5)' }/>;
    }

    if (query.isError) {
      return <Text>Something went wrong. Try refreshing the page or come back later.</Text>;
    }

    const resultCategories = visibleCategories.filter(cat => itemsGroups[cat.id]);

    if (resultCategories.length === 0 && !externalSearchItem) {
      if (names.loading) {
        return <ContentLoader text="Searching names..."/>;
      }
      if (names.unavailable) {
        return <Text>Name service is temporarily unavailable.</Text>;
      }
      if (typeof missingBlock === 'string') {
        return <Text overflowWrap="anywhere">{ missingBlock }</Text>;
      }
      if (missingBlock) {
        return (
          <SearchBarSuggestBlockCountdown
            blockHeight={ searchTerm }
            isMultichain={ Boolean(multichainConfig()) }
            onClick={ onItemClick }
          />
        );
      }

      return showAssistant && !paxNames ? null : <Text>No results found.</Text>;
    }

    return (
      <>
        { !category && !itemsGroups.block && typeof missingBlock === 'string' && (
          <Text color="text.secondary" overflowWrap="anywhere" mb={ 2 }>{ missingBlock }</Text>
        ) }
        { resultCategories.length > 1 && (
          <AdaptiveTabs
            tabs={ categoryTabs }
            onValueChange={ handleTabsValueChange }
            onFocusChange={ handleTabsFocusChange }
            defaultValue={ currentTab }
            variant="secondary"
            size="sm"
            pb={ 5 }
            w="100%"
            overflowX="hidden"
            minH="calc(var(--chakra-spacing-12) + var(--chakra-spacing-1))"
            h="auto"
            flexShrink={ 0 }
            listProps={{
              overflowX: 'auto',
              mb: 0,
              mt: 0,
              bgColor: 'raised',
            }}
          />
        ) }
        <Flex
          containerType="inline-size"
          containerName="search-results"
          minH={ 0 }
          minW={ 0 }
          overscrollBehavior="contain"
          flexDirection="column"
          overflowY="auto"
          ref={ scrollContainerRef }
          onScroll={ debouncedHandleScroll }
        >
          { resultCategories.map((cat, index) => {
            return (
              <Box key={ cat.id } flexShrink={ 0 } data-scroll-target={ `cat_${ cat.id }` }>
                <Text
                  textStyle="label"
                  role="heading"
                  aria-level={ 3 }
                  mt={ index === 0 ? 1 : 4 }
                  mb={ 2 }
                  ref={ (el: HTMLParagraphElement | null) => {
                    if (el) {
                      categoriesRefs.current.set(cat.id, el);
                    } else {
                      categoriesRefs.current.delete(cat.id);
                    }
                  } }
                  data-id={ cat.id }
                >
                  { FILTER_LABELS[filter] ?? cat.title }
                </Text>
                { cat.id !== 'app' && cat.id !== 'zetaChainCCTX' && itemsGroups[cat.id]?.map((item, index) => (
                  <SearchBarSuggestItem
                    key={ index }
                    data={ item }
                    isMobile={ isMobile }
                    searchTerm={ searchTerm }
                    onClick={ onItemClick }
                    addressFormat={ settingsContext?.addressFormat }
                  />
                )) }
                { cat.id === 'app' && itemsGroups[cat.id]?.map((item, index) => (
                  <SearchBarSuggestApp
                    key={ index }
                    data={ item }
                    isMobile={ isMobile }
                    searchTerm={ searchTerm }
                    onClick={ onItemClick }
                  />
                ),
                ) }
                { cat.id === 'zetaChainCCTX' && itemsGroups[cat.id]?.map((item, index) => (
                  <SearchBarSuggestZetaChainCCTX
                    key={ index }
                    data={ item }
                    isMobile={ isMobile }
                    searchTerm={ searchTerm }
                    onClick={ onItemClick }
                  />
                ),
                ) }
              </Box>
            );
          }) }
          { externalSearchItem && <ExternalSearchItem item={ externalSearchItem }/> }
        </Flex>
      </>
    );
  })();

  return (
    <>
      { showAssistant && assistant && (
        <Box
          flexShrink={ 0 }
          bgColor="raised"
          color="text.primary"
          borderColor="hairline"
          borderBottomWidth="var(--chakra-border-widths-1)"
          pb={ 3 }
          mb={ 3 }
        >
          <Text textStyle="label" role="heading" aria-level={ 3 } mb={ 2 }>ASK</Text>
          <Text id={ disclosureId } textStyle="sm" color="text.primary">
            Your question is sent to an outside AI model. Do not include private information.
          </Text>
          <Button
            type="button"
            aria-describedby={ disclosureId }
            variant="plain"
            color="text.primary"
            w="100%"
            justifyContent="flex-start"
            whiteSpace="normal"
            overflowWrap="anywhere"
            height="auto"
            minH={ 11 }
            px={ 0 }
            textAlign="left"
            disabled={ assistant.pending }
            onClick={ assistant.ask }
          >
            { assistant.pending ? 'Asking…' : `Ask: ${ assistant.question }` }
          </Button>
          <Box role="status" aria-live="polite">
            { assistant.answer && (
              <>
                <Text whiteSpace="pre-wrap" overflowWrap="anywhere" maxW="72ch">{ assistant.answer.answer }</Text>
                <Text color="text.muted" textStyle="xs" mt={ 2 }>
                  model output, not chain data · { assistant.answer.model }
                </Text>
              </>
            ) }
          </Box>
          { assistant.error && <Text role="alert" color="text.muted">{ assistant.error }</Text> }
        </Box>
      ) }
      { content }
    </>
  );
};

export default SearchBarSuggest;
