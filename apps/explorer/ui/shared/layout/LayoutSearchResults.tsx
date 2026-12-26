import { debounce, isEqual, omit } from 'es-toolkit';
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
  const currentRouter = React.useRef(router);
  const inFlight = React.useRef(new Map<string, typeof router.query>());
  const submitted = React.useRef<string | undefined>(query);

  React.useEffect(() => {
    currentRouter.current = router;
  }, [ router ]);

  const search = React.useCallback((value: string) => {
    submitted.current = value;
    const current = currentRouter.current;
    if (value === getQueryParamString(current.query.q)) return;
    const params = omit(current.query, [ 'page', 'next_page_params', 'redirect', 'q' ]);
    const target = value ? { ...params, q: value } : params;
    if (isEqual(inFlight.current.get(value), target)) return;
    inFlight.current.set(value, target);
    void current.push(
      { pathname: current.pathname, query: target },
      undefined,
      { shallow: true },
    ).catch(() => false).then(completed => {
      if (!completed && inFlight.current.get(value) === target) inFlight.current.delete(value);
    });
  }, []);

  const liveSearch = React.useMemo(() => debounce(search, 300), [ search ]);
  React.useEffect(() => () => liveSearch.cancel(), [ liveSearch ]);
  React.useEffect(() => {
    if (isEqual(inFlight.current.get(query), currentRouter.current.query)) {
      inFlight.current.delete(query);
      // A late completion can land after the latest search, or during the next debounce.
      if (submitted.current !== undefined) search(submitted.current);
      return;
    }
    liveSearch.cancel();
    submitted.current = query;
    setTerm(query);
  }, [ query, router.asPath, liveSearch, search ]);

  const handleChange = React.useCallback((value: string) => {
    submitted.current = undefined;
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
