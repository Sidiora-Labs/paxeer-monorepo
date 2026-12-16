import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import type { ScanPaginationProps } from 'ui/shared/scan';

// The node supplies a cursor per 50 records. Split that batch locally so a size
// change never discards records or sends a synthetic cursor to the node.
export default function useRecordPages<T>(items: Array<T>, cursor: PaginationParams, loading: boolean) {
  const [ size, setSize ] = React.useState(25);
  const [ offset, setOffset ] = React.useState(0);
  const perBatch = 50 / size;
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const index = Math.min(last, offset);
  const firstPage = (cursor.page - 1) * perBatch + 1;
  const pagination: ScanPaginationProps = {
    ...cursor,
    isVisible: true,
    isLoading: loading || cursor.isLoading,
    page: firstPage + index,
    pageCount: cursor.hasNextPage || loading ? undefined : firstPage + last,
    canGoBackwards: index > 0 || cursor.canGoBackwards,
    hasNextPage: index < last || cursor.hasNextPage,
    onNextPageClick: () => {
      if (index < last) {
        setOffset(index + 1);
      } else {
        setOffset(0);
        cursor.onNextPageClick();
      }
    },
    onPrevPageClick: () => {
      if (index > 0) {
        setOffset(index - 1);
      } else {
        setOffset(perBatch - 1);
        cursor.onPrevPageClick();
      }
    },
    resetPage: () => {
      setOffset(0);
      if (cursor.page > 1) {
        cursor.resetPage();
      }
    },
    onLastPageClick: cursor.hasNextPage ? undefined : () => setOffset(last),
  };

  return {
    pagination,
    records: items.slice(index * size, (index + 1) * size),
    pageSize: {
      value: size,
      options: [ 10, 25, 50 ],
      onValueChange: (value: number) => {
        setSize(value);
        setOffset(0);
      },
      isLoading: loading,
    },
  };
}
