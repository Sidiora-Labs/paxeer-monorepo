import { Box } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import type { FormEvent } from 'react';
import React from 'react';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useIsMobile from 'lib/hooks/useIsMobile';
import * as mixpanel from 'lib/mixpanel/index';
import { getRecentSearchKeywords, saveToRecentKeywords } from 'lib/recentSearchKeywords';
import { Button } from 'toolkit/chakra/button';
import { useDisclosure } from 'toolkit/hooks/useDisclosure';
import { SearchActivityContext } from 'ui/shared/search/SearchActivity';
import type { Category } from 'ui/shared/search/utils';
import NativePopover from 'ui/snippets/overlays/NativePopover';

import SearchBarBackdrop from './SearchBarBackdrop';
import SearchBarInput from './SearchBarInput';
import SearchBarRecentKeywords from './SearchBarRecentKeywords';
import SearchBarSuggest from './SearchBarSuggest/SearchBarSuggest';
import { SearchDraft } from './SearchDraft';
import type { Filter } from './SearchFilter';
import { useSearchAssistant } from './useSearchQuery';
import useSearchWithClusters from './useSearchWithClusters';
import { getSearchRedirectRoute, useSearchRedirect, useSearchRequestGuard } from './utils';

const paxeerXFeature = config.features.paxeerXLists;

type Props = {
  isHeroBanner?: boolean;
  compact?: boolean;
  category?: Category;
  onGoToSearchResults?: (term: string) => void;
};

const SearchBarDesktop = ({ isHeroBanner, category, compact, onGoToSearchResults }: Props) => {
  const [ selectedFilter, setFilter ] = React.useState<Filter>('all');
  const filter = useIsMobile() ? 'all' : selectedFilter;
  const inputRef = React.useRef<HTMLFormElement>(null);
  const panelId = React.useId();
  const anchorName = `--search-${ panelId.replace(/[^\w-]/g, '') }`;

  const { open, onClose, onOpen } = useDisclosure();
  const router = useRouter();

  const recentSearchKeywords = getRecentSearchKeywords();

  const draft = React.useContext(SearchDraft);
  const search = useSearchWithClusters(draft?.current?.value ?? '');
  const { searchTerm, debouncedSearchTerm, handleSearchTermChange, query, zetaChainCCTXQuery, externalSearchItem } = search;
  const assistant = useSearchAssistant(search);
  const resolveSearchRoute = useSearchRedirect();
  const searchGuard = useSearchRequestGuard();
  const searchTermRef = React.useRef(searchTerm);
  const searchActivity = React.useContext(SearchActivityContext);
  const searchHeldRef = React.useRef(false);

  React.useEffect(() => {
    if (!isHeroBanner || !searchActivity) return;
    const active = searchHeldRef.current && searchTerm.trim().length > 0 && (
      searchTerm !== debouncedSearchTerm || query.isFetching || zetaChainCCTXQuery.isFetching
    );
    if (!active) {
      searchActivity(false);
      return;
    }
    searchActivity(true);
  }, [ debouncedSearchTerm, isHeroBanner, query.isFetching, searchActivity, searchTerm, zetaChainCCTXQuery.isFetching ]);

  React.useEffect(() => () => {
    if (isHeroBanner) {
      searchActivity?.(false);
    }
  }, [ isHeroBanner, searchActivity ]);

  React.useEffect(() => {
    searchTermRef.current = searchTerm;
  }, [ searchTerm ]);

  const handleTermChange = React.useCallback((value: string) => {
    searchGuard.discard();
    searchTermRef.current = value;
    handleSearchTermChange(value);
  }, [ searchGuard, handleSearchTermChange ]);

  const navigateToResults = React.useCallback(async(redirect: boolean) => {
    if (searchTerm) {
      const isCurrentRequest = searchGuard.start(searchTerm);
      const resultRoute = paxeerXFeature.isEnabled ?
        await resolveSearchRoute(searchTerm, redirect) :
        getSearchRedirectRoute(searchTerm, redirect);

      if (!isCurrentRequest(searchTermRef.current)) {
        return;
      }

      const url = route(resultRoute);
      mixpanel.logEvent(mixpanel.EventTypes.SEARCH_QUERY, {
        'Search query': searchTerm,
        'Source page type': mixpanel.getPageType(router.pathname),
        'Result URL': url,
      });
      saveToRecentKeywords(searchTerm);
      if (onGoToSearchResults && resultRoute.pathname === '/search-results') {
        onGoToSearchResults(searchTerm);
        onClose();
      } else {
        router.push(resultRoute, undefined, { shallow: resultRoute.pathname === '/search-results' });
      }
    }
  }, [ searchTerm, router, resolveSearchRoute, searchGuard, onGoToSearchResults, onClose ]);

  const handleSubmit = React.useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (assistant.canAsk) {
      searchGuard.discard();
      void assistant.ask();
      onOpen();
      return;
    }
    navigateToResults(true);
  }, [ assistant, navigateToResults, searchGuard, onOpen ]);

  const handleViewAllResultsClick = React.useCallback(() => {
    navigateToResults(false);
  }, [ navigateToResults ]);

  const handleFocus = React.useCallback(() => {
    searchHeldRef.current = true;
    onOpen();
  }, [ onOpen ]);

  const handleBlur = React.useCallback(() => {
    searchHeldRef.current = false;
    searchActivity?.(false);
  }, [ searchActivity ]);

  const handleFilterChange = React.useCallback((value: Filter) => {
    setFilter(value);
    inputRef.current?.querySelector('input')?.focus();
    onOpen();
  }, [ onOpen ]);

  const handleDismiss = React.useCallback(() => {
    searchHeldRef.current = false;
    searchGuard.discard();
    searchActivity?.(false);
    onClose();
  }, [ onClose, searchActivity, searchGuard ]);

  const handleOpenChange = React.useCallback(({ open }: { open: boolean }) => {
    if (open) onOpen();
    else handleDismiss();
  }, [ onOpen, handleDismiss ]);

  const handleClear = React.useCallback(() => {
    handleTermChange('');
    inputRef.current?.querySelector('input')?.focus();
  }, [ handleTermChange ]);

  const handleItemClick = React.useCallback((event: React.MouseEvent<HTMLAnchorElement>) => {
    searchGuard.discard();
    mixpanel.logEvent(mixpanel.EventTypes.SEARCH_QUERY, {
      'Search query': searchTerm,
      'Source page type': mixpanel.getPageType(router.pathname),
      'Result URL': event.currentTarget.href,
    });
    saveToRecentKeywords(searchTerm);
    onClose();
  }, [ searchGuard, router.pathname, searchTerm, onClose ]);

  const routePath = router.asPath?.split('?')?.[0];
  React.useEffect(() => {
    const initial = draft?.current;
    if (draft) draft.current = null;
    handleTermChange(initial?.value ?? '');
    if (initial?.focused) inputRef.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [ routePath, handleTermChange, draft ]);

  const showAllResultsLink = searchTerm.trim().length > 0 && (
    (query.data && query.data.length >= 50) ||
    (zetaChainCCTXQuery.data && zetaChainCCTXQuery.data?.items.length > 10)
  );

  const isSuggestOpen = open && (searchTerm.trim().length > 0 || recentSearchKeywords.length > 0);
  const showAssistant = searchTerm.trim().length > 0 && config.features.assistant.isEnabled &&
    Boolean(assistant.canAsk || assistant.answer || assistant.error);

  return (
    <>
      <SearchBarInput
        ref={ inputRef }
        filter={ filter }
        onFilterChange={ isHeroBanner && !category ? handleFilterChange : undefined }
        onChange={ handleTermChange }
        onSubmit={ handleSubmit }
        onFocus={ handleFocus }
        onBlur={ handleBlur }
        onHide={ handleDismiss }
        onClear={ handleClear }
        isHeroBanner={ isHeroBanner }
        compact={ compact }
        value={ searchTerm }
        isSuggestOpen={ isSuggestOpen }
        suggestionId={ panelId }
        css={{ anchorName }}
      />
      <NativePopover
        id={ panelId }
        aria-label="Search suggestions"
        open={ isSuggestOpen }
        onOpenChange={ handleOpenChange }
        anchorRef={ inputRef }
        anchorName={ anchorName }
        matchAnchorWidth
        minW={ showAssistant ? 'min(calc(var(--chakra-spacing-80) * 2), calc(100dvw - var(--chakra-spacing-8)))' : undefined }
        w={ isHeroBanner && !compact ? 'calc(var(--chakra-spacing-80) * 2)' : 'var(--chakra-spacing-80)' }
        p={ 4 }
        { ...(showAssistant ? {
          css: {
            '@supports (width: anchor-size(width))': { width: 'anchor-size(width)' },
            '@supports (position-area: bottom)': {
              positionAnchor: anchorName,
              positionArea: 'bottom span-all',
              justifySelf: 'anchor-center',
              positionTryFallbacks: 'flip-block',
              inset: 'auto',
              margin: 0,
              marginInline: 'var(--chakra-spacing-4)',
              marginBlockStart: 'var(--chakra-spacing-2)',
            },
          },
        } : {}) }
      >
        <Box color="text.primary" maxH="50dvh" minH={ 0 } display="flex" flexDirection="column" overflowY="auto">
          { searchTerm.trim().length === 0 && recentSearchKeywords.length > 0 && (
            <SearchBarRecentKeywords onClick={ handleTermChange } onClear={ handleDismiss }/>
          ) }
          { searchTerm.trim().length > 0 && (
            <SearchBarSuggest
              assistant={ assistant }
              query={ query }
              searchTerm={ debouncedSearchTerm }
              onItemClick={ handleItemClick }
              zetaChainCCTXQuery={ zetaChainCCTXQuery }
              externalSearchItem={ filter === 'all' ? externalSearchItem : null }
              category={ category }
              filter={ filter }
            />
          ) }
        </Box>
        { showAllResultsLink && (
          <Box pt={ 2 } borderTopWidth="var(--chakra-border-widths-1)" borderColor="hairline">
            <Button
              variant="link"
              textStyle="sm"
              onClick={ handleViewAllResultsClick }
            >
              View all results
            </Button>
          </Box>
        ) }
      </NativePopover>
      <SearchBarBackdrop isOpen={ isSuggestOpen }/>
    </>
  );
};

export default SearchBarDesktop;
