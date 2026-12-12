'use client';

import { HydrationBoundary, useQueryClient, type DehydratedState, type QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';

const PublicKeys = createContext<ReadonlySet<string>>(new Set());

export function usePublicQueryKeys() {
  return useContext(PublicKeys);
}

const ReadTime = createContext<number | undefined>(undefined);

/** Use the same initial candle bounds even if startup crosses a bucket boundary. */
export function usePublicReadTime() {
  return useContext(ReadTime);
}

export function receivedState(client: QueryClient, state: DehydratedState, now: number): DehydratedState {
  const cache = client.getQueryCache();
  return {
    mutations: [],
    queries: state.queries.map(query => {
      // Leave existing entries to TanStack's timestamp comparison. A navigation
      // must never stamp an older server result over an intervening live event.
      if (cache.get(query.queryHash)) return query;
      // Flight thenables can resolve synchronously in the browser even though
      // SSR rendered the pending state. Keep that first render identical and
      // let Query update its clock when the original promise settles.
      return {
        ...query,
        ...(query.promise && { promise: Promise.resolve(query.promise).then(value => value) }),
        dehydratedAt: now,
        state: query.state.status === 'success' ? { ...query.state, dataUpdatedAt: now } : query.state,
      };
    }),
  };
}

export function PublicHydration({ state, children, readTime }: {
  state: DehydratedState; children: ReactNode; readTime?: number;
}) {
  const client = useQueryClient();
  const received = useMemo(() => receivedState(client, state, Date.now()), [client, state]);
  const parent = usePublicQueryKeys();
  const keys = useMemo(() => new Set([...parent, ...received.queries.map(query => query.queryHash)]), [parent, received]);
  return (
    <PublicKeys.Provider value={keys}>
      <ReadTime.Provider value={readTime}>
        <HydrationBoundary state={received}>{children}</HydrationBoundary>
      </ReadTime.Provider>
    </PublicKeys.Provider>
  );
}
