// @vitest-environment jsdom

import { act, fireEvent, render } from '@testing-library/react';
import type { NextRouter } from 'next/dist/client/router';
import mitt from 'next/dist/shared/lib/mitt';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import { useRouter } from 'next/router';
import React from 'react';

import { Link } from 'toolkit/chakra/link';
import { Provider } from 'toolkit/chakra/provider';
import type SearchResultsInput from 'ui/searchResults/SearchResultsInput';
import { afterEach, expect, test, vi } from 'vitest';

import LayoutSearchResults from './LayoutSearchResults';
import { nextRouterModule, routerState } from './testWrapper';

const push = vi.fn();
vi.mock('./Layout', () => ({
  'default': ({ renderSearchBar, children }: React.PropsWithChildren<{ renderSearchBar: () => React.ReactNode }>) => (
    <>{ renderSearchBar() }{ children }</>
  ),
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

function setup(children: React.ReactNode = null) {
  vi.useFakeTimers();
  routerState.pathname = '/search-results';
  const events = mitt();
  const open = vi.fn((url: string) => new Promise<boolean>(resolve => {
    setTimeout(() => {
      events.emit('routeChangeStart', '/explorer' + url, { shallow: false });
      resolve(true);
    }, 400);
  }));
  type Query = Record<string, string>;
  const path = (query: Query) => `${ routerState.pathname }?${ new URLSearchParams(query) }`;
  let address: string;
  let router: NextRouter;
  const setRoute = (query: Query, asPath = path(query)) => {
    address = asPath;
    routerState.query = query;
    router = {
      ...nextRouterModule().useRouter(), asPath, events, basePath: '/explorer',
      push: (url, as, options) => {
        if (typeof url === 'string') return open(url);
        if (url.pathname && url.pathname !== routerState.pathname) return open(url.pathname);
        return push(url, as, options);
      },
      replace: url => open(typeof url === 'string' ? url : url.pathname ?? ''),
    };
  };
  const initial = { q: 'initial', tab: 'tokens', page: '2' };
  setRoute(initial);
  const page = () => (
    <RouterContext.Provider value={ router }>
      <LayoutSearchResults>{ children && <Provider>{ children }</Provider> }</LayoutSearchResults>
    </RouterContext.Provider>
  );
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
  return { input, type, wait, complete, cancel, fail, arrive, publishQuery, start, navigate, pop, initial, unmount, open, events, container };
}

test.each([ 'mouse', 'touch', 'keyboard' ])('opening a result by %s stops the search before a delayed route start', (source) => {
  const { type, wait, open, events, container } = setup(<Link href="/blocks">Result</Link>);
  const link = container.querySelector('a')!;
  const started = vi.fn();
  events.on('routeChangeStart', started);
  type('initialq');
  wait(100);
  if (source === 'touch') {
    fireEvent.touchStart(link);
    fireEvent.touchEnd(link);
  }
  if (source === 'keyboard') {
    link.focus();
    fireEvent.keyDown(link, { key: 'Enter' });
  }
  fireEvent.click(link, { detail: source === 'keyboard' ? 0 : 1 });
  expect(open).toHaveBeenCalledWith('/blocks');
  wait(399);
  expect(push).not.toHaveBeenCalled();
  expect(started).not.toHaveBeenCalled();
  wait(1);
  expect(started).toHaveBeenCalledWith('/explorer/blocks', { shallow: false });
  expect(push).not.toHaveBeenCalled();
});

const OpenResult = ({ method }: { method: 'push' | 'replace' }) => {
  const router = useRouter();
  const handleClick = React.useCallback(() => void router[method]({ pathname: '/blocks' }).catch(() => false), [ router, method ]);
  return <button onClick={ handleClick }>Result</button>;
};

test.each([ 'push', 'replace' ] as const)('a programmatic %s stops the waiting search immediately', (method) => {
  const { type, wait, open, container } = setup(<OpenResult method={ method }/>);
  type('pending');
  wait(299);
  fireEvent.click(container.querySelector('button')!);
  expect(open).toHaveBeenCalledWith('/blocks');
  wait(400);
  expect(push).not.toHaveBeenCalled();
});

test.each([ 'cancel', 'fail' ])('a result navigation that reports %s keeps the draft editable', async(outcome) => {
  const { type, wait, open, container, input, events, complete } = setup(<OpenResult method="push"/>);
  open.mockImplementationOnce(async(url) => {
    const error = Object.assign(new Error('Navigation failed'), { cancelled: outcome === 'cancel' });
    events.emit('routeChangeStart', '/explorer' + url, { shallow: false });
    events.emit('routeChangeError', error, '/explorer' + url, { shallow: false });
    if (error.cancelled) return false;
    throw error;
  });
  type('initialq');
  await act(async() => {
    fireEvent.click(container.querySelector('button')!);
  });
  expect(open).toHaveBeenCalledTimes(1);
  expect(input.value).toBe('initialq');
  type(input.value + 'r');
  wait(299);
  expect(push).not.toHaveBeenCalled();
  wait(1);
  complete[0]();
  expect(routerState.query.q).toBe('initialqr');
});

function preventClick(event: React.MouseEvent) {
  event.preventDefault();
}

test.each([ 'ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'middle', 'blank', 'prevented', 'inert' ])(
  '%s click keeps the original search deadline',
  (kind) => {
    const { type, wait, open, container, complete } = setup(kind === 'inert' ? <span>Result</span> : (
      <Link href="/blocks" target={ kind === 'blank' ? '_blank' : undefined } onClick={ kind === 'prevented' ? preventClick : undefined }>
        Result
      </Link>
    ));
    const target = container.querySelector(kind === 'inert' ? 'span' : 'a')!;
    type('pending');
    wait(200);
    // Suppress browser navigation only after the link has handled the event.
    document.addEventListener('click', event => event.preventDefault(), { once: true });
    if (kind === 'middle') {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 });
      Object.defineProperty(click, 'which', { value: 2 });
      fireEvent(target, click);
    } else {
      fireEvent.click(target, { [kind]: true });
    }
    expect(open).not.toHaveBeenCalled();
    wait(99);
    expect(push).not.toHaveBeenCalled();
    wait(1);
    expect(push).toHaveBeenCalledTimes(1);
    complete[0]();
    expect(routerState.query.q).toBe('pending');
  },
);

test('a fragment link on this page keeps the waiting search', () => {
  const { type, wait, open, container, complete } = setup(<Link href="#results">Results</Link>);
  type('pending');
  wait(200);
  fireEvent.click(container.querySelector('a')!);
  expect(open).toHaveBeenCalledWith('/search-results?q=initial&tab=tokens&page=2#results');
  wait(100);
  complete[0]();
  expect(routerState.query.q).toBe('pending');
});

test.each([ 'initial', 'other' ])('a delayed results link selects its tab and word %s', (word) => {
  const href = `/search-results?q=${ word }&tab=all`;
  const { type, wait, input, open, container, arrive } = setup(<Link href={ href }>Results</Link>);
  type('pending');
  fireEvent.click(container.querySelector('a')!);
  expect(open).toHaveBeenCalledWith(href);
  wait(400);
  arrive({ q: word, tab: 'all' });
  expect(input.value).toBe(word);
  expect(push).not.toHaveBeenCalled();
});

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
  const finish = (index: number) => {
    publishQuery(index);
    expect(input.value).toBe('si');
    complete[index]();
    expect(input.value).toBe('si');
  };
  finish(first);
  finish(second);
  wait(300);
  expect(push).toHaveBeenCalledTimes(second === 0 ? 3 : 2);
  if (second === 0) finish(2);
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
  const finish = (index: number) => {
    publishQuery(index);
    expect(input.value).toBe('sid');
    complete[index]();
    expect(input.value).toBe('sid');
  };
  order.forEach(finish);
  complete.slice(3).forEach((_, index) => finish(index + 3));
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
