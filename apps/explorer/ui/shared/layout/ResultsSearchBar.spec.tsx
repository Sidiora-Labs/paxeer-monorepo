// @vitest-environment jsdom

import { act, fireEvent, render } from '@testing-library/react';
import mitt from 'next/dist/shared/lib/mitt';
import React from 'react';

import type SearchResultsInput from 'ui/searchResults/SearchResultsInput';
import { afterEach, expect, test, vi } from 'vitest';

import LayoutSearchResults from './LayoutSearchResults';
import { nextRouterModule, routerState } from './testWrapper';

const { push, useRouter } = vi.hoisted(() => ({ push: vi.fn(), useRouter: vi.fn() }));
vi.mock('next/router', () => ({ useRouter }));
vi.mock('./Layout', () => ({
  'default': ({ renderSearchBar }: { renderSearchBar: () => React.ReactNode }) => renderSearchBar(),
}));

vi.mock('ui/searchResults/SearchResultsInput', () => ({
  'default': function Input({ searchTerm, handleSubmit, handleSearchTermChange }: React.ComponentProps<typeof SearchResultsInput>) {
    const onChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
      handleSearchTermChange(event.target.value);
    }, [ handleSearchTermChange ]);
    return (
      <form onSubmit={ handleSubmit }>
        <input name="q" value={ searchTerm } onChange={ onChange }/>
      </form>
    );
  },
}));

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  routerState.pathname = '/search-results';
  const events = mitt();
  type Query = Record<string, string>;
  const path = (query: Query) => `${ routerState.pathname }?${ new URLSearchParams(query) }`;
  let address: string;
  const setRoute = (query: Query, asPath = path(query)) => {
    address = asPath;
    routerState.query = query;
    useRouter.mockReturnValue({ ...nextRouterModule().useRouter(), asPath, push, events, basePath: '/explorer' });
  };
  const initial = { q: 'initial', tab: 'tokens', page: '2' };
  setRoute(initial);
  const page = () => <LayoutSearchResults>{ null }</LayoutSearchResults>;
  const { container, rerender, unmount } = render(page());
  const input = container.querySelector<HTMLInputElement>('input[name=q]')!;
  const arrive = (query: Query, asPath?: string) => {
    setRoute(query, asPath);
    rerender(page());
  };
  const publishQuery = (index: number) => arrive(push.mock.calls[index][0].query, address);
  const start = (query: Query, shallow = false) => act(() => {
    events.emit('routeChangeStart', '/explorer' + path(query), { shallow });
  });
  const navigate = (query: Query) => {
    start(query);
    arrive(query);
  };
  const pop = (query: Query) => {
    window.history.replaceState({}, '', path(query));
    fireEvent(window, new PopStateEvent('popstate'));
    start(query, true);
    arrive(query);
  };
  const complete: Array<() => void> = [];
  const cancel: Array<() => void> = [];
  const fail: Array<() => void> = [];
  push.mockReset().mockImplementation(({ query }) => new Promise<boolean>((resolve, reject) => {
    start(query, true);
    complete.push(() => {
      arrive(query);
      resolve(true);
    });
    cancel.push(() => resolve(false));
    fail.push(() => reject(new Error('Navigation failed')));
  }));
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  const wait = (ms: number) => act(() => {
    vi.advanceTimersByTime(ms);
  });
  return { input, type, wait, complete, cancel, fail, arrive, publishQuery, start, navigate, pop, initial, unmount };
}

test('publishing the query and then the address cannot undo an edit', () => {
  const { input, type, wait, publishQuery, complete } = setup();
  type('s');
  wait(300);
  publishQuery(0);
  type('si');
  complete[0]();
  expect(input.value).toBe('si');
  wait(300);
  complete[1]();
  expect(routerState.query.q).toBe('si');
});

test.each([ 'cancel', 'fail' ] as const)('an address arriving after a push reports %s keeps the last letter', async(outcome) => {
  const bar = setup();
  bar.type('s');
  bar.wait(300);
  bar.type('si');
  await act(async() => bar[outcome][0]());
  bar.complete[0]();
  expect(bar.input.value).toBe('si');
  bar.wait(300);
  bar.complete[1]();
  expect(routerState.query.q).toBe('si');
});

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
  const { input, type, wait, complete, publishQuery } = setup();
  type('s');
  wait(330);
  type('si');
  wait(330);
  expect(push).toHaveBeenCalledTimes(2);
  publishQuery(first);
  expect(input.value).toBe('si');
  complete[first]();
  expect(input.value).toBe('si');
  publishQuery(second);
  expect(input.value).toBe('si');
  complete[second]();
  expect(input.value).toBe('si');
  wait(300);
  expect(push).toHaveBeenCalledTimes(second === 0 ? 3 : 2);
  if (second === 0) complete[2]();
  expect(input.value).toBe('si');
  expect(routerState.query.q).toBe('si');
});

test.each([
  [ 0, 1, 2 ], [ 0, 2, 1 ], [ 1, 0, 2 ], [ 1, 2, 0 ], [ 2, 0, 1 ], [ 2, 1, 0 ],
])('keeps the full word through three completions ordered %i, %i, %i', (...order) => {
  const { input, type, wait, complete, publishQuery } = setup();
  for (const word of [ 's', 'si', 'sid' ]) {
    type(word);
    wait(300);
  }
  expect(push).toHaveBeenCalledTimes(3);
  for (const index of order) {
    publishQuery(index);
    expect(input.value).toBe('sid');
    complete[index]();
    expect(input.value).toBe('sid');
  }
  complete.slice(3).forEach(finish => finish());
  expect(routerState.query.q).toBe('sid');
});

test('keeps each edit through 300 seeded schedules of key presses and delayed publications', async() => {
  let seed = 147;
  const random = (limit: number) => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed % limit;
  };
  const { type, input, wait, cancel, complete, publishQuery } = setup();
  let next = 0;
  for (let run = 0; run < 300; run++) {
    let word = '';
    const pending: Array<number> = [];
    const check = () => expect(input.value).toBe(word);
    const collect = () => {
      while (next < complete.length) pending.push(next++);
      check();
    };
    const publish = async() => {
      const [ index ] = pending.splice(random(pending.length), 1);
      if (random(3) === 0) {
        await act(async() => cancel[index]());
        check();
      }
      if (random(3) === 0) {
        publishQuery(index);
        check();
      }
      complete[index]();
      collect();
    };
    for (const letter of [ 'sidiora', 'paxeer', 'wrapped' ][run % 3]) {
      word += letter;
      type(word);
      check();
      wait(random(650));
      collect();
      if (pending.length && random(2)) await publish();
    }
    wait(300);
    collect();
    while (pending.length) await publish();
    expect(routerState.query.q).toBe(word);
    expect(push.mock.calls.at(-1)?.[0].query.q).toBe(word);
  }
});

test('a link cancels the waiting word before its address arrives', () => {
  const { type, wait, start, arrive, input } = setup();
  type('pending');
  const destination = { q: 'outside' };
  start(destination, true);
  wait(300);
  expect(push).not.toHaveBeenCalled();
  arrive(destination);
  expect(input.value).toBe('outside');
});

test('back and forward restore the field and back cancels a pending search', () => {
  const { input, type, wait, complete, pop, initial } = setup();
  type('second');
  wait(300);
  complete[0]();
  type('third');
  wait(200);
  pop(initial);
  expect(input.value).toBe('initial');
  wait(300);
  expect(push).toHaveBeenCalledTimes(1);
  pop({ q: 'second', tab: 'tokens' });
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
