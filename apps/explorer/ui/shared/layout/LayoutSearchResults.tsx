import { debounce, omit } from 'es-toolkit';
import type { NextRouter } from 'next/dist/client/router';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import { formatUrl } from 'next/dist/shared/lib/router/utils/format-url';
import { useRouter } from 'next/router';
import React from 'react';
import { flushSync } from 'react-dom';

import type { Props } from './types';

import getQueryParamString from 'lib/router/getQueryParamString';
import SearchResultsInput from 'ui/searchResults/SearchResultsInput';

import LayoutDefault from './Layout';

type SearchBarProps = {
  router: NextRouter;
  cancelSearch: React.RefObject<(() => void) | null>;
};

const ResultsSearchBar = ({ router, cancelSearch }: SearchBarProps) => {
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
    const cancel = () => {
      liveSearch.cancel();
      submitted.current = undefined;
      pending.current = undefined;
    };
    cancelSearch.current = cancel;
    const navigate = (url: URL) => {
      cancel();
      setTerm(url.searchParams.getAll('q').join(','));
    };
    const onPopState = () => navigate(new URL(window.location.href));
    const onStart = (address: string, { shallow }: { shallow: boolean }) => {
      // A shallow push announces its start asynchronously, before it publishes any query changes.
      if (shallow && starting.current.delete(address)) return;
      const url = new URL(address, window.location.href);
      const current = currentRouter.current;
      // Leaving can still fail. Only another results view supplies a new search term.
      if (url.pathname !== current.basePath + current.pathname) return cancel();
      navigate(url);
    };
    router.events.on('routeChangeStart', onStart);
    window.addEventListener('popstate', onPopState);
    return () => {
      cancelSearch.current = null;
      router.events.off('routeChangeStart', onStart);
      window.removeEventListener('popstate', onPopState);
      liveSearch.cancel();
    };
  }, [ router.events, liveSearch, cancelSearch ]);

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

const LayoutSearchResults = ({ children }: Props) => {
  const router: NextRouter = useRouter();
  const cancelSearch = React.useRef<(() => void) | null>(null);
  const renderSearchBar = React.useCallback(() => <ResultsSearchBar router={ router } cancelSearch={ cancelSearch }/>, [ router ]);
  // Links and page actions request navigation before routeChangeStart. Search pushes use the original router.
  const pageRouter = React.useMemo(() => {
    const wrap = (navigate: NextRouter['push']): NextRouter['push'] => (...args) => {
      const target = args[1] ?? args[0];
      const [ destination ] = (typeof target === 'string' ? target : formatUrl(target)).split('#');
      if (destination && destination !== router.asPath.split('#')[0]) cancelSearch.current?.();
      return navigate(...args);
    };
    return { ...router, push: wrap(router.push), replace: wrap(router.replace) };
  }, [ router ]);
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

  return (
    <RouterContext.Provider value={ pageRouter }>
      <LayoutDefault renderSearchBar={ renderSearchBar }>{ content }</LayoutDefault>
    </RouterContext.Provider>
  );
};

export default LayoutSearchResults;
