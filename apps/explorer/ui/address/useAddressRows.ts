import { useRouter } from 'next/router';
import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import type { ScanPaginationProps } from 'ui/shared/scan';

// The API advances by opaque cursors in batches of 50. Split a batch locally without
// changing its cursor or pretending that a capped tab counter identifies the last page.
export default function useAddressRows<T>(items: Array<T> | undefined, server: PaginationParams) {
  const router = useRouter();
  const [ size, setSize ] = React.useState(25);
  const [ position, setPosition ] = React.useState({ page: 1, offset: 0 });
  const count = items?.length ?? 0;
  const lastOffset = Math.max(0, Math.ceil(count / size) - 1);
  const offset = position.page === server.page ? Math.min(position.offset, lastOffset) : 0;
  const start = offset * size;
  const page = (server.page - 1) * (50 / size) + offset + 1;
  const hasNext = offset < lastOffset;
  const scope = JSON.stringify([ router.query.hash, router.query.tab, router.query.filter, router.query.sort,
    router.query.order, router.query.type, router.query.token ]);

  React.useEffect(() => {
    setPosition({ page: 1, offset: 0 });
  }, [ scope ]);

  const pagination: ScanPaginationProps = {
    ...server,
    page,
    pageCount: !server.hasNextPage ? page + lastOffset - offset : undefined,
    isVisible: server.isVisible || count > 0,
    hasNextPage: server.hasNextPage || hasNext,
    canGoBackwards: offset > 0 || server.canGoBackwards,
    resetPage: () => {
      setPosition({ page: 1, offset: 0 });
      if (server.page > 1) {
        server.resetPage();
      }
    },
    onNextPageClick: () => {
      if (hasNext) {
        setPosition({ page: server.page, offset: offset + 1 });
      } else {
        setPosition({ page: server.page + 1, offset: 0 });
        server.onNextPageClick();
      }
    },
    onPrevPageClick: () => {
      if (offset) {
        setPosition({ page: server.page, offset: offset - 1 });
      } else {
        setPosition({ page: server.page - 1, offset: 50 / size - 1 });
        server.onPrevPageClick();
      }
    },
    onLastPageClick: !server.hasNextPage ? () => setPosition({ page: server.page, offset: lastOffset }) : undefined,
  };

  return {
    items: items?.slice(start, start + size),
    pagination,
    pageSize: count ? {
      value: size,
      options: [ 25, 50 ],
      isLoading: server.isLoading,
      onValueChange: (next: number) => {
        setPosition({ page: server.page, offset: 0 });
        setSize(next);
      },
    } : undefined,
  };
}
