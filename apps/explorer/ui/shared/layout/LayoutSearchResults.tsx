import { debounce, omit } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';
import { flushSync } from 'react-dom';

import type { Props } from './types';

import getQueryParamString from 'lib/router/getQueryParamString';
import SearchResultsInput from 'ui/searchResults/SearchResultsInput';

import LayoutDefault from './Layout';

const ResultsSearchBar = () => {
  const router = useRouter();
  const query = getQueryParamString(router.query.q);
  const [ term, setTerm ] = React.useState(query);

  const search = React.useCallback((value: string) => {
    if (value === query) return;
    const params = omit(router.query, [ 'page', 'next_page_params', 'redirect', 'q' ]);
    void router.push(
      { pathname: router.pathname, query: value ? { ...params, q: value } : params },
      undefined,
      { shallow: true },
    );
  }, [ query, router ]);

  const liveSearch = React.useMemo(() => debounce(search, 300), [ search ]);
  React.useEffect(() => () => liveSearch.cancel(), [ liveSearch ]);
  React.useEffect(() => setTerm(query), [ query ]);

  const handleChange = React.useCallback((value: string) => {
    setTerm(value);
    liveSearch(value);
  }, [ liveSearch ]);

  const handleSubmit = React.useCallback((event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    liveSearch.cancel();
    search(term);
  }, [ liveSearch, search, term ]);

  return <SearchResultsInput searchTerm={ term } handleSubmit={ handleSubmit } handleSearchTermChange={ handleChange }/>;
};

const renderSearchBar = () => <ResultsSearchBar/>;

const LayoutSearchResults = ({ children }: Props) => {
  const router = useRouter();
  const [ , refresh ] = React.useReducer((value: number) => value + 1, 0);

  React.useEffect(() => {
    const handleRouteChange = () => {
      flushSync(refresh);
    };

    router.events.on('routeChangeComplete', handleRouteChange);
    return () => router.events.off('routeChangeComplete', handleRouteChange);
  }, [ router.events ]);

  const tab = getQueryParamString(router.query.tab);
  const content = React.isValidElement(children) ? React.cloneElement(children, { key: tab || 'all' }) : children;

  return <LayoutDefault renderSearchBar={ renderSearchBar }>{ content }</LayoutDefault>;
};

export default LayoutSearchResults;
