import { debounce, omit } from 'es-toolkit';
import { formatUrl } from 'next/dist/shared/lib/router/utils/format-url';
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
  const starting = React.useRef(new Set<string>());
  const submitted = React.useRef<string | undefined>(undefined);
  const pending = React.useRef<string | undefined>(undefined);

  React.useEffect(() => {
    currentRouter.current = router;
  }, [ router ]);

  const search = React.useCallback((value: string) => {
    submitted.current = value;
    const current = currentRouter.current;
    if (value === getQueryParamString(current.query.q) || pending.current === value) return;
    const params = omit(current.query, [ 'page', 'next_page_params', 'redirect', 'q' ]);
    const target = { pathname: current.pathname, query: value ? { ...params, q: value } : params };
    const address = current.basePath + formatUrl(target);
    starting.current.add(address);
    pending.current = value;
    void current.push(target, undefined, { shallow: true }).catch(() => false).then(completed => {
      starting.current.delete(address);
      if (!completed && pending.current === value) pending.current = undefined;
    });
  }, []);

  const liveSearch = React.useMemo(() => debounce(search, 300), [ search ]);
  React.useEffect(() => {
    const navigate = (url: URL) => {
      liveSearch.cancel();
      submitted.current = undefined;
      pending.current = undefined;
      setTerm(url.searchParams.getAll('q').join(','));
    };
    const onPopState = () => navigate(new URL(window.location.href));
    const onStart = (address: string, { shallow }: { shallow: boolean }) => {
      // A shallow push announces its start asynchronously, before it publishes any query changes.
      if (shallow && starting.current.delete(address)) return;
      navigate(new URL(address, window.location.href));
    };
    router.events.on('routeChangeStart', onStart);
    window.addEventListener('popstate', onPopState);
    return () => {
      router.events.off('routeChangeStart', onStart);
      window.removeEventListener('popstate', onPopState);
      liveSearch.cancel();
    };
  }, [ router.events, liveSearch ]);

  React.useEffect(() => {
    // A stale publication can only reassert the submitted search, never change the draft.
    if (pending.current === query) pending.current = undefined;
    if (submitted.current !== undefined && submitted.current !== query) search(submitted.current);
  }, [ query, search ]);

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
