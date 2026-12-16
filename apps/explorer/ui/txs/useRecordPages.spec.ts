// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import { expect, it, vi } from 'vitest';

import useRecordPages from './useRecordPages';

const cursor: PaginationParams = {
  page: 1, isVisible: true, hasNextPage: true, hasPages: true, isLoading: false, canGoBackwards: false,
  onNextPageClick: vi.fn(), onPrevPageClick: vi.fn(), resetPage: vi.fn(),
};

const rows = Array.from({ length: 50 }, (_, i) => i);

it('exhausts the local records before following the server cursor and backs up to the last slice', () => {
  const { result, rerender } = renderHook(({ data, pagination }) => useRecordPages(data, pagination, false),
    { initialProps: { data: rows, pagination: cursor } });
  expect(result.current.records).toEqual(rows.slice(0, 25));
  expect(result.current.pagination.onLastPageClick).toBeUndefined();
  act(result.current.pagination.onNextPageClick);
  expect(result.current.records).toEqual(rows.slice(25));
  expect(cursor.onNextPageClick).not.toHaveBeenCalled();
  act(result.current.pagination.onNextPageClick);
  expect(cursor.onNextPageClick).toHaveBeenCalledOnce();
  rerender({ data: [ 50, 51 ], pagination: { ...cursor, page: 2, hasNextPage: false, canGoBackwards: true } });
  expect(result.current.records).toEqual([ 50, 51 ]);
  expect(result.current.pagination.pageCount).toBe(3);
  act(result.current.pagination.onPrevPageClick);
  expect(cursor.onPrevPageClick).toHaveBeenCalledOnce();
  rerender({ data: rows, pagination: cursor });
  expect(result.current.records).toEqual(rows.slice(25));
  act(result.current.pagination.resetPage);
  expect(result.current.pagination.page).toBe(1);
});

it('changes size and jumps to the final slice only when the endpoint is known', () => {
  const { result } = renderHook(() => useRecordPages(rows, { ...cursor, hasNextPage: false }, false));
  act(() => result.current.pageSize.onValueChange(10));
  expect(result.current.pagination.pageCount).toBe(5);
  act(() => result.current.pagination.onLastPageClick?.());
  expect(result.current.records).toEqual(rows.slice(40));
  act(() => result.current.pageSize.onValueChange(50));
  expect(result.current.records).toEqual(rows);
});
