'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getWalletCollectibles, type CollectiblesCursor } from '@/lib/data/facades/collectibles';
import { readInQueryScope, scopedQueryKey, useWalletQueryScope } from '@/lib/queries/scope';
import { GhostPill, RegionMessage, SkeletonRows } from './states';

function repeatsCursor(
  next: CollectiblesCursor | null,
  previous: (CollectiblesCursor | null)[]
) {
  if (!next) return false;
  const key = JSON.stringify(Object.entries(next).sort());
  return previous.some(
    (cursor) => cursor !== null && JSON.stringify(Object.entries(cursor).sort()) === key
  );
}

function CollectibleImage({ source, name }: { source: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  return source && !failed ? (
    // Only the raster-only media route supplies an image; animation and external links are ignored.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={source}
      alt={name}
      width={64}
      height={64}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="size-16 shrink-0 rounded-xl object-cover"
    />
  ) : (
    <span
      role="img"
      aria-label="Image unavailable"
      className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-pax-container-high text-pax-secondary"
    >
      <span aria-hidden="true">{name.slice(0, 1)}</span>
    </span>
  );
}

export function Collectibles({ address, chainId }: { address?: string; chainId: number | null }) {
  const scope = useWalletQueryScope();
  const supported = chainId === 125;
  const query = useInfiniteQuery({
    queryKey: scopedQueryKey(['collectibles', chainId, address?.toLowerCase() ?? ''], scope),
    initialPageParam: null as CollectiblesCursor | null,
    queryFn: ({ pageParam, signal }) =>
      readInQueryScope(scope, signal, () => {
        if (chainId !== 125) throw new Error('Collectibles are unavailable on this network');
        return getWalletCollectibles(address!, pageParam, { chainId });
      }),
    getNextPageParam: (last, _pages, _lastParam, pageParams) =>
      repeatsCursor(last.next_page_params, pageParams) ? null : last.next_page_params,
    enabled: Boolean(address) && supported,
    staleTime: 45_000,
    retry: false,
  });
  const paginationFailed = repeatsCursor(
    query.data?.pages.at(-1)?.next_page_params ?? null,
    query.data?.pages.slice(0, -1).map((page) => page.next_page_params) ?? []
  );
  const items = [
    ...new Map(
      query.data?.pages.flatMap((page) => page.items).map((item) => [item.id, item])
    ).values(),
  ];
  const retry = () => {
    if (query.isFetchNextPageError) void query.fetchNextPage();
    else void query.refetch();
  };

  return (
    <section
      aria-label="Collectibles"
      aria-busy={query.isFetching}
      className="rounded-card bg-pax-card py-4"
    >
      <h2 className="px-4 text-title font-semibold text-pax-strong">Collectibles</h2>
      {!supported ? (
        <RegionMessage tone="unavailable" text="Collectibles are unavailable on this network." />
      ) : !address ? (
        <RegionMessage text="Connect an account to see collectibles." />
      ) : query.isPending ? (
        <div role="status" aria-label="Loading collectibles">
          <SkeletonRows count={3} />
        </div>
      ) : (
        <>
          {items.length > 0 && (
            <ul className="mt-3 grid grid-cols-1 gap-3 px-4 sm:grid-cols-2">
              {items.map((item) => (
                <li key={item.id} className="flex min-w-0 items-center gap-3">
                  <CollectibleImage
                    key={`${item.id}:${item.image}`}
                    source={item.image}
                    name={item.name}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-subhead font-medium text-pax-primary">
                      {item.name}
                    </p>
                    <p className="truncate text-footnote text-pax-secondary">{item.collection}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {query.isError || paginationFailed ? (
            <RegionMessage
              tone="unavailable"
              text={
                paginationFailed ? 'More collectibles did not load.' : 'Collectibles did not load.'
              }
              action={{ label: 'Try again', onPress: retry }}
            />
          ) : items.length === 0 ? (
            <RegionMessage
              text={query.hasNextPage ? 'No collectibles on this page.' : 'No collectibles yet.'}
            />
          ) : null}
          {query.isFetchingNextPage ? (
            <p role="status" className="px-4 py-3 text-subhead text-pax-secondary">
              Loading more collectibles...
            </p>
          ) : query.hasNextPage && !query.isError ? (
            <div className="mt-3 flex justify-center">
              <GhostPill
                onClick={() => {
                  if (!query.isFetching) void query.fetchNextPage();
                }}
              >
                Show more
              </GhostPill>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
