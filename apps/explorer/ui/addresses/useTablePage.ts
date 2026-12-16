import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import getItemIndex from 'lib/getItemIndex';
import type { ScanPaginationProps } from 'ui/shared/scan';
import { formatScanTableCount } from 'ui/shared/scan';

const RESPONSE_SIZE = 50;
const options = [ 25, RESPONSE_SIZE ];

// A cursor advances by a full API response. Visit both halves locally at 25 rows.
export default function useTablePage<T>(rows: Array<T> = [], cursor: PaginationParams, itemsName: string, filterKey = '') {
  const [ size, setSize ] = React.useState(RESPONSE_SIZE);
  const [ offset, setOffset ] = React.useState(0);
  React.useEffect(() => {
    setOffset(0);
  }, [ filterKey ]);

  const start = offset < rows.length ? offset : 0;
  const page = (cursor.page - 1) * (RESPONSE_SIZE / size) + start / size + 1;
  const hasLocalNext = start + size < rows.length;
  const changeOffset = (value: number) => {
    setOffset(value);
    window.scrollTo(0, 0);
  };

  const pagination: ScanPaginationProps = {
    ...cursor,
    page,
    pageCount: cursor.hasNextPage ? undefined : page + Math.max(0, Math.ceil((rows.length - start) / size) - 1),
    isVisible: rows.length > 0 || cursor.isVisible,
    canGoBackwards: start > 0 || cursor.canGoBackwards,
    hasNextPage: hasLocalNext || cursor.hasNextPage,
    onNextPageClick: () => {
      if (hasLocalNext) {
        changeOffset(start + size);
      } else {
        setOffset(0);
        cursor.onNextPageClick();
      }
    },
    onPrevPageClick: () => {
      if (start > 0) {
        changeOffset(start - size);
      } else {
        setOffset(RESPONSE_SIZE - size);
        cursor.onPrevPageClick();
      }
    },
    resetPage: () => {
      changeOffset(0);
      if (cursor.page > 1) {
        cursor.resetPage();
      }
    },
    onLastPageClick: !cursor.hasNextPage && hasLocalNext ? () => changeOffset(Math.floor((rows.length - 1) / size) * size) : undefined,
  };

  return {
    items: rows.slice(start, start + size),
    pageStartIndex: getItemIndex(start, cursor.page),
    summary: formatScanTableCount({
      kind: cursor.hasNextPage ? 'more_than' : 'total',
      value: getItemIndex(rows.length - 1, cursor.page),
      itemsName,
    }),
    pagination,
    pageSize: {
      value: size,
      options,
      isLoading: cursor.isLoading,
      onValueChange: (value: number) => {
        setSize(value);
        setOffset(0);
      },
    },
  };
}
