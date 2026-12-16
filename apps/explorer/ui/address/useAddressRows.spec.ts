// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';

import { describe, expect, it, vi } from 'vitest';

import useAddressRows from './useAddressRows';

vi.mock('next/router', () => ({ useRouter: () => ({ query: { hash: 'address' } }) }));

describe('address cursor pagination', () => {
  it('splits a batch locally, then advances by cursor and returns to the last slice', () => {
    const server = {
      page: 1, resetPage: vi.fn(), onNextPageClick: vi.fn(), onPrevPageClick: vi.fn(),
      isLoading: false, isVisible: true, hasPages: true, hasNextPage: true, canGoBackwards: false,
    };
    const items = Array.from({ length: 50 }, (_, index) => index);
    const { result, rerender } = renderHook(() => useAddressRows(items, server));
    expect(result.current.items).toEqual(items.slice(0, 25));
    expect(result.current.pagination.pageCount).toBeUndefined();
    act(() => result.current.pagination.onNextPageClick());
    expect(result.current.items).toEqual(items.slice(25));
    expect(server.onNextPageClick).not.toHaveBeenCalled();
    act(() => result.current.pagination.onNextPageClick());
    expect(server.onNextPageClick).toHaveBeenCalledOnce();
    server.page = 2;
    server.canGoBackwards = true;
    server.hasNextPage = false;
    rerender();
    expect(result.current.pagination.page).toBe(3);
    expect(result.current.pagination.pageCount).toBe(4);
    act(() => result.current.pagination.onPrevPageClick());
    expect(server.onPrevPageClick).toHaveBeenCalledOnce();
    server.page = 1;
    rerender();
    expect(result.current.items).toEqual(items.slice(25));
    act(() => result.current.pageSize?.onValueChange(50));
    expect(result.current.items).toEqual(items);
    expect(result.current.pagination.page).toBe(1);
  });
});
