import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

// The API returns 50 rows per cursor. Split locally so Next never skips the
// second half, and include rows appended by the live feed before advancing.
const SERVER_SIZE = 50;

export default function useBlockRows<T>(items: Array<T>, cursor: PaginationParams, total?: number) {
  const [ size, setSize ] = React.useState(25);
  const [ position, setPosition ] = React.useState({ page: 1, part: 0 });
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const part = position.page === cursor.page ? Math.min(last, position.part) : 0;
  const page = (cursor.page - 1) * (SERVER_SIZE / size) + part + 1;
  const estimatedPages = total ? Math.max(page + 1, Math.ceil(total / size)) : undefined;
  const hasNextPage = part < last || cursor.hasNextPage;

  function goTo(next: number) {
    if (next < 0) {
      setPosition({ page: cursor.page - 1, part: Infinity });
      cursor.onPrevPageClick();
    } else if (next > last) {
      setPosition({ page: cursor.page + 1, part: 0 });
      cursor.onNextPageClick();
    } else {
      setPosition({ page: cursor.page, part: next });
    }
  }

  return {
    rows: items.slice(part * size, (part + 1) * size),
    pageSize: {
      value: size,
      options: [ 25, SERVER_SIZE ],
      isLoading: cursor.isLoading,
      onValueChange: (value: number) => {
        setSize(value);
        setPosition({ page: cursor.page, part: 0 });
      },
    },
    pagination: {
      ...cursor,
      page,
      pageCount: cursor.hasNextPage ? estimatedPages : page + last - part,
      isVisible: true,
      hasNextPage,
      canGoBackwards: part > 0 || cursor.canGoBackwards,
      onPrevPageClick: () => goTo(part - 1),
      onNextPageClick: () => goTo(part + 1),
      onLastPageClick: cursor.hasNextPage ? undefined : () => goTo(last),
      resetPage: () => {
        setPosition({ page: 1, part: 0 });
        if (cursor.page > 1) cursor.resetPage();
      },
    },
  };
}
