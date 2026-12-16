import React from 'react';

import { SCAN_ROWS_PER_PAGE } from 'ui/shared/scan';

export default function useTablePage<T>(items: Array<T>, isLoading = false) {
  const [ size, setSize ] = React.useState(SCAN_ROWS_PER_PAGE[0]);
  const [ requested, setPage ] = React.useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(requested, pageCount);

  return {
    rows: items.slice((page - 1) * size, page * size),
    pageSize: {
      value: size, isLoading,
      onValueChange: (value: number) => {
        setSize(value);
        setPage(1);
      },
    },
    pagination: {
      page, pageCount, hasPages: pageCount > 1, isVisible: true, isLoading,
      hasNextPage: page < pageCount, canGoBackwards: page > 1,
      resetPage: () => setPage(1), onLastPageClick: () => setPage(pageCount),
      onNextPageClick: () => setPage(page + 1), onPrevPageClick: () => setPage(page - 1),
    },
  };
}
