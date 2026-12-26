// @vitest-environment jsdom

import { act, fireEvent } from '@testing-library/react';
import React from 'react';

import { afterEach, expect, test, vi } from 'vitest';

import LayoutSearchResults from './LayoutSearchResults';
import { nextRouterModule, render, routerState } from './testWrapper';

const { push, useRouter } = vi.hoisted(() => ({ push: vi.fn(), useRouter: vi.fn() }));
vi.mock('next/router', () => ({ useRouter }));
vi.mock('./Layout', () => ({
  'default': ({ renderSearchBar }: { renderSearchBar: () => React.ReactNode }) => renderSearchBar(),
}));

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  routerState.pathname = '/search-results';
  const setRoute = (query: Record<string, string>) => {
    routerState.query = query;
    const asPath = `${ routerState.pathname }?${ new URLSearchParams(query) }`;
    useRouter.mockReturnValue({ ...nextRouterModule().useRouter(), asPath, push });
  };
  const initial = { q: 'initial', tab: 'tokens', page: '2' };
  setRoute(initial);
  const page = () => <LayoutSearchResults>{ null }</LayoutSearchResults>;
  const { container, rerender, unmount } = render(page());
  const input = container.querySelector<HTMLInputElement>('input[name=q]')!;
  const navigate = (query: Record<string, string>) => {
    setRoute(query);
    rerender(page());
  };
  const complete: Array<() => void> = [];
  push.mockReset().mockImplementation(({ query }) => new Promise<boolean>(resolve => {
    complete.push(() => {
      navigate(query);
      resolve(true);
    });
  }));
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  const wait = (ms: number) => act(() => {
    vi.advanceTimersByTime(ms);
  });
  return { input, type, wait, complete, navigate, initial, unmount };
}

test('keeps each letter typed 330 ms apart while earlier searches finish', () => {
  const { input, type, wait, complete } = setup();
  type('');
  for (const [ index, letter ] of Array.from('sidiora').entries()) {
    type(input.value + letter);
    if (index > 0) complete[index - 1]();
    expect(input.value).toBe('sidiora'.slice(0, index + 1));
    wait(330);
  }
  complete[6]();
  expect(routerState.query.q).toBe('sidiora');
});

test('an earlier completion preserves the remaining debounce time', () => {
  const { type, wait, complete } = setup();
  type('s');
  wait(330);
  type('si');
  wait(200);
  complete[0]();
  wait(99);
  expect(push).toHaveBeenCalledTimes(1);
  wait(1);
  expect(push).toHaveBeenCalledTimes(2);
  complete[1]();
  expect(routerState.query.q).toBe('si');
});

test.each([ [ 0, 1 ], [ 1, 0 ] ])('keeps the latest search when pushes finish in order %i, %i', (first, second) => {
  const { input, type, wait, complete } = setup();
  type('s');
  wait(330);
  type('si');
  wait(330);
  expect(push).toHaveBeenCalledTimes(2);
  complete[first]();
  expect(input.value).toBe('si');
  complete[second]();
  expect(input.value).toBe('si');
  wait(300);
  expect(push).toHaveBeenCalledTimes(second === 0 ? 3 : 2);
  if (second === 0) complete[2]();
  expect(input.value).toBe('si');
  expect(routerState.query.q).toBe('si');
});

test('back and forward restore the field and back cancels a pending search', () => {
  const { input, type, wait, complete, navigate, initial } = setup();
  type('second');
  wait(300);
  complete[0]();
  type('third');
  wait(200);
  navigate(initial);
  expect(input.value).toBe('initial');
  wait(300);
  expect(push).toHaveBeenCalledTimes(1);
  navigate({ q: 'second', tab: 'tokens' });
  expect(input.value).toBe('second');
});

test('a link to another tab with the same query cancels a pending edit', () => {
  const { input, type, wait, navigate } = setup();
  type('pending');
  navigate({ q: 'initial', tab: 'all' });
  expect(input.value).toBe('initial');
  wait(300);
  expect(push).not.toHaveBeenCalled();
});

test('a link with the same word as an outstanding search can select a different tab', () => {
  const { input, type, wait, navigate } = setup();
  type('s');
  wait(300);
  type('si');
  navigate({ q: 's', tab: 'all' });
  expect(input.value).toBe('s');
  wait(300);
  expect(push).toHaveBeenCalledTimes(1);
});

test('submitting during the wait pushes once', () => {
  const { input, type, wait, complete } = setup();
  type('submitted');
  wait(100);
  fireEvent.submit(input.form!);
  expect(push).toHaveBeenCalledTimes(1);
  wait(300);
  expect(push).toHaveBeenCalledTimes(1);
  complete[0]();
  expect(routerState.query.q).toBe('submitted');
});

test('clearing removes the search and pagination but keeps the tab', () => {
  const { input, type, wait, complete } = setup();
  type('');
  wait(300);
  complete[0]();
  expect(input.value).toBe('');
  expect(routerState.query).toEqual({ tab: 'tokens' });
});

test('leaving during the wait cancels the search', () => {
  const { type, wait, unmount } = setup();
  type('pending');
  unmount();
  wait(300);
  expect(push).not.toHaveBeenCalled();
});
