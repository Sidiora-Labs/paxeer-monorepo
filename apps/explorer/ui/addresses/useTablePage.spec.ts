// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';

import { afterEach, expect, it, vi } from 'vitest';

import useTablePage from './useTablePage';

const rows = Array.from({ length: 50 }, (_, index) => index + 1);
const cursor = {
  page: 1,
  hasPages: true,
  hasNextPage: true,
  isVisible: true,
  isLoading: false,
  canGoBackwards: false,
  onNextPageClick: vi.fn(),
  onPrevPageClick: vi.fn(),
  resetPage: vi.fn(),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('visits both halves of a cursor before requesting more accounts', () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const { result } = renderHook(() => useTablePage(rows, cursor, 'accounts'));
  act(() => result.current.pageSize.onValueChange(25));
  expect(result.current.items).toEqual(rows.slice(0, 25));
  act(() => result.current.pagination.onNextPageClick());
  expect(cursor.onNextPageClick).not.toHaveBeenCalled();
  expect(result.current.pageStartIndex).toBe(26);
  expect(result.current.items).toEqual(rows.slice(25));
  act(() => result.current.pagination.onNextPageClick());
  expect(cursor.onNextPageClick).toHaveBeenCalledOnce();
});

it('uses the last partial page to calculate the last rank and page count', () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const last = { ...cursor, page: 2, hasNextPage: false, canGoBackwards: true };
  const { result } = renderHook(() => useTablePage(rows.slice(0, 29), last, 'accounts'));
  act(() => result.current.pageSize.onValueChange(25));
  expect(result.current.summary).toBe('A total of 79 accounts found');
  expect(result.current.pagination.pageCount).toBe(4);
  act(() => result.current.pagination.onLastPageClick?.());
  expect(result.current.pageStartIndex).toBe(76);
  expect(result.current.items).toHaveLength(4);
  act(() => result.current.pagination.onPrevPageClick());
  expect(result.current.pageStartIndex).toBe(51);
});
