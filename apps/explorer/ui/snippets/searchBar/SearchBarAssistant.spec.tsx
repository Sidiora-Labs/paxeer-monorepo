// @vitest-environment jsdom

import { render as baseRender } from '@testing-library/react';
import { apiResolver } from 'next/dist/server/api-utils/node/api-resolver';
import nodeFetch from 'node-fetch';
import { createServer } from 'node:http';
import React from 'react';

import type { QuickSearchResultItem } from 'types/client/search';

import { blockQuestion, privateSearchTerms, shortHexQuestion } from 'mocks/search/assistant';
import * as searchFixture from 'mocks/search/index';
import * as assistantRoute from 'pages/api/assistant';
import { Provider } from 'toolkit/chakra/provider';
import colors from 'toolkit/theme/foundations/colors';
import semanticTokens from 'toolkit/theme/foundations/semanticTokens';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { afterAll, beforeAll, beforeEach, afterEach, expect, test, vi } from 'vitest';
import { fireEvent, wrapper as TestApp } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_MARKETPLACE_ENABLED: 'false',
    NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '',
    NEXT_PUBLIC_ASSISTANT_ENABLED: 'true',
  };
});

const { push, logEvent } = vi.hoisted(() => ({ push: vi.fn(), logEvent: vi.fn() }));
vi.mock('next/router', async() => {
  const router = (await import('ui/shared/layout/testWrapper')).nextRouterModule();
  return { useRouter: () => ({ ...router.useRouter(), push }) };
});
vi.mock('lib/mixpanel/index', async(importOriginal) => ({ ...await importOriginal<object>(), logEvent }));

const EnabledSearchBarDesktop = (await import('./SearchBarDesktop')).default;
const EnabledSearchBarMobile = (await import('./SearchBarMobile')).default;
window.__envs.NEXT_PUBLIC_ASSISTANT_ENABLED = 'false';
vi.resetModules();
const DisabledSearchBarDesktop = (await import('./SearchBarDesktop')).default;
window.__envs.NEXT_PUBLIC_ASSISTANT_ENABLED = 'true';

let origin: string;
let matches: Array<QuickSearchResultItem> = [];
const answerText = 'Paxeer X uses chain id 125.';
const server = createServer((req, res) => {
  void apiResolver(req, res, {}, assistantRoute, {
    dev: false,
    previewModeId: 'ask-panel-test',
    previewModeEncryptionKey: 'ask-panel-test',
    previewModeSigningKey: 'ask-panel-test',
  }, false);
});

beforeAll(async() => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a local TCP listener');
  origin = `http://127.0.0.1:${ address.port }`;
});

afterAll(async() => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});
afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  routerState.pathname = '/';
  routerState.query = {};
  window.localStorage.clear();
  matches = [];
  push.mockClear();
  logEvent.mockClear();
  const page = new URL(origin);
  vi.stubEnv('NEXT_PUBLIC_APP_PROTOCOL', 'http');
  vi.stubEnv('NEXT_PUBLIC_APP_HOST', page.hostname);
  vi.stubEnv('NEXT_PUBLIC_APP_PORT', page.port);
  vi.stubEnv('NEXT_PUBLIC_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('EXPLORER_ASSISTANT_BASE_URL', 'https://assistant.example/v1');
  vi.stubEnv('EXPLORER_ASSISTANT_MODEL', 'test/model');
  vi.stubEnv('EXPLORER_ASSISTANT_API_KEY', 'panel-test-secret');
  fetchMock.resetMocks();
  fetchMock.mockResponse(async(request) => {
    if (request.url === 'https://assistant.example/v1/chat/completions') {
      return {
        body: JSON.stringify({ choices: [ { message: { content: answerText } } ] }),
        headers: { 'Content-Type': 'application/json' },
      };
    }
    if (request.url.endsWith('/api/assistant')) {
      const response = await nodeFetch(`${ origin }/api/assistant`, {
        method: request.method,
        headers: { 'Content-Type': 'application/json', origin, 'sec-fetch-site': 'same-origin' },
        body: await request.text(),
      });
      return { body: await response.text(), status: response.status, headers: { 'Content-Type': 'application/json' } };
    }
    return {
      body: JSON.stringify(request.url.includes('/api/v2/search/quick') ? matches : {}),
      headers: { 'Content-Type': 'application/json' },
    };
  });
});

async function loadSearch(enabled: boolean) {
  return enabled ? EnabledSearchBarDesktop : DisabledSearchBarDesktop;
}

function typeQuestion(container: HTMLElement, term: string): HTMLInputElement {
  const input = container.querySelector('input')!;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: term } });
  return input;
}

function askRow(): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find(button => button.textContent?.startsWith('Ask:'));
}

test('askRowPresentForQuestionsAndNoMatches', async() => {
  const SearchBarDesktop = await loadSearch(true);
  const { container } = render(<SearchBarDesktop/>);
  typeQuestion(container, 'Explain this network');
  await vi.waitFor(() => expect(askRow()?.textContent).toBe('Ask: Explain this network'));
  expect(document.querySelector('[role="heading"]')?.textContent).toBe('ASK');
  matches = [ searchFixture.address1 ];
  typeQuestion(container, 'What is this address?');
  await vi.waitFor(() => expect(askRow()?.textContent).toBe('Ask: What is this address?'));
  await vi.waitFor(() => expect(document.querySelector('[data-scroll-target="cat_address"]')).not.toBeNull());
  expect(document.querySelector('[role="heading"]')?.textContent).toBe('ASK');
}, 20_000);

test('askRowAndPanelAbsentWhenDisabled', async() => {
  const SearchBarDesktop = await loadSearch(false);
  const { container } = render(<SearchBarDesktop/>);
  typeQuestion(container, 'What is Paxeer?');
  await vi.waitFor(() => expect(document.body.textContent).toContain('No results found.'));
  expect(askRow()).toBeUndefined();
  expect(Array.from(document.querySelectorAll('[role="heading"]')).some(el => el.textContent === 'ASK')).toBe(false);
  expect(document.body.textContent).not.toContain('model output, not chain data');
  expect(fetchMock.mock.calls.some(([ url ]) => String(url).endsWith('/api/assistant'))).toBe(false);
}, 20_000);

test('entityMatchesKeepOrdinarySearchWithoutAsk', async() => {
  matches = [ searchFixture.address1 ];
  const SearchBarDesktop = await loadSearch(true);
  const { container } = render(<SearchBarDesktop/>);
  typeQuestion(container, '0xb64a');
  await vi.waitFor(() => expect(document.querySelector('[data-scroll-target="cat_address"]')).not.toBeNull());
  expect(askRow()).toBeUndefined();
  expect(document.body.textContent).not.toContain('model output, not chain data');
}, 20_000);

test('askClickRendersRealRouteAnswerAndLabel', async() => {
  routerState.pathname = '/address/[hash]';
  routerState.query = { hash: '0x123' };
  const SearchBarDesktop = await loadSearch(true);
  const { container } = render(<SearchBarDesktop/>);
  typeQuestion(container, 'What chain is this?');
  await vi.waitFor(() => expect(askRow()).toBeDefined());
  fireEvent.click(askRow()!);
  await vi.waitFor(() => expect(document.body.textContent).toContain(answerText));
  const heading = Array.from(document.querySelectorAll('[role="heading"]')).find(el => el.textContent === 'ASK')!;
  expect(heading).toBeDefined();
  expect(heading.parentElement?.textContent).toContain('model output, not chain data · test/model');
  expect(heading.parentElement?.querySelector('[role="status"]')?.textContent).toContain(answerText);
  const sent = fetchMock.mock.calls.find(([ url ]) => String(url).endsWith('/api/assistant'))!;
  expect(String(sent[0])).toBe('/explorer/api/assistant');
  expect(sent[1]?.method).toBe('POST');
  expect(JSON.parse(String(sent[1]?.body))).toEqual({ question: 'What chain is this?' });
  expect(sent[1]?.referrerPolicy).toBe('origin');
  expect(sent[1]?.redirect).toBe('error');
  expect(fetchMock.mock.calls.filter(([ url ]) => String(url).includes('/chat/completions'))).toHaveLength(1);
  expect(document.body.textContent).not.toContain('panel-test-secret');
  typeQuestion(container, 'Another question?');
  await vi.waitFor(() => expect(document.body.textContent).not.toContain(answerText));
}, 20_000);

test('askShowsUnavailableError', async() => {
  vi.stubEnv('EXPLORER_ASSISTANT_BASE_URL', '');
  const SearchBarDesktop = await loadSearch(true);
  const { container } = render(<SearchBarDesktop/>);
  typeQuestion(container, 'Can you help?');
  await vi.waitFor(() => expect(askRow()).toBeDefined());
  fireEvent.click(askRow()!);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent)
    .toBe('Assistant unavailable. Please try again later.'));
  expect(fetchMock.mock.calls.filter(([ url ]) => String(url).endsWith('/api/assistant'))).toHaveLength(1);
  expect(fetchMock.mock.calls.filter(([ url ]) => String(url).includes('/chat/completions'))).toHaveLength(0);
  expect(document.body.textContent).not.toContain('model output, not chain data');
}, 20_000);

const disclosure = 'Your question is sent to an outside AI model. Do not include private information.';
const assistantCalls = () => fetchMock.mock.calls.filter(([ url ]) => String(url).endsWith('/api/assistant'));

async function openSearch(variant: string) {
  if (variant === 'mobile') {
    render(<EnabledSearchBarMobile/>);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await vi.waitFor(() => expect(document.querySelector('input')).not.toBeNull());
  } else {
    render(<EnabledSearchBarDesktop/>);
  }
  const input = document.querySelector('input')!;
  input.focus();
  return input;
}

// Supply the native key defaults missing from the DOM test environment.
function tabToAsk(input: HTMLInputElement) {
  const controls = Array.from(document.querySelectorAll<HTMLElement>('input, button, a[href]'))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]'));
  // The drawer's focus trap excludes zero-size controls in a layout-free document.
  for (const control of controls) Object.defineProperty(control, 'offsetHeight', { value: 32 });
  input.focus();
  expect(document.activeElement).toBe(input);
  for (const next of controls.slice(controls.indexOf(input) + 1)) {
    if (fireEvent.keyDown(document.activeElement!, { key: 'Tab' })) next.focus();
    if (document.activeElement === askRow()) break;
  }
  expect(document.activeElement).toBe(askRow());
}

for (const variant of [ 'desktop', 'mobile' ]) {
  test.each([ 'What is a receipt?', 'Explain the network' ])(variant + ' Enter searches for %s', async(term) => {
    const input = await openSearch(variant);
    typeQuestion(document.body, term);
    await vi.waitFor(() => expect(askRow()).toBeDefined());
    if (fireEvent.keyDown(input, { key: 'Enter' })) fireEvent.submit(input.form!);
    expect(assistantCalls()).toHaveLength(0);
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith(
      { pathname: '/search-results', query: { q: term, redirect: 'true' } }, undefined, { shallow: true },
    ));
    expect(logEvent).toHaveBeenCalledWith('Search query', { 'Source page type': 'Homepage' });
  });

  test(variant + ' discloses the destination before Ask', async() => {
    await openSearch(variant);
    typeQuestion(document.body, shortHexQuestion);
    await vi.waitFor(() => expect(askRow()).toBeDefined());
    expect(askRow()!.parentElement?.textContent).toContain(disclosure);
    expect(document.getElementById(askRow()!.getAttribute('aria-describedby')!)?.textContent).toBe(disclosure);
    expect(assistantCalls()).toHaveLength(0);
  });

  test.each([ 'click', 'Tab and Enter' ])(variant + ' sends only the question on Ask by %s', async(action) => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: '0x123', q: 'previous' };
    const input = await openSearch(variant);
    typeQuestion(document.body, blockQuestion);
    await vi.waitFor(() => expect(askRow()).toBeDefined());
    expect(assistantCalls()).toHaveLength(0);
    const button = askRow()!;
    expect(button.type).toBe('button');
    if (action === 'click') {
      fireEvent.click(button);
    } else {
      tabToAsk(input);
      if (fireEvent.keyDown(button, { key: 'Enter' })) fireEvent.click(button, { detail: 0 });
    }
    await vi.waitFor(() => expect(document.body.textContent).toContain(answerText));
    expect(document.body.textContent).toContain('model output, not chain data · test/model');
    expect(assistantCalls()).toHaveLength(1);
    expect(JSON.parse(String(assistantCalls()[0][1]?.body))).toEqual({ question: blockQuestion });
    expect(fetchMock.mock.calls.filter(([ url ]) => String(url).includes('/chat/completions'))).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
    expect(logEvent).not.toHaveBeenCalled();
  });

  test(variant + ' hides Ask for private searches and questions', async() => {
    await openSearch(variant);
    for (const term of privateSearchTerms) {
      typeQuestion(document.body, 'Explain (' + term + ')?');
      expect(askRow()).toBeUndefined();
      typeQuestion(document.body, term);
      await vi.waitFor(() => {
        expect(fetchMock.mock.calls.some(([ url ]) => String(url).includes('/search/quick') &&
          new URL(String(url), origin).searchParams.get('q') === term)).toBe(true);
        expect(document.body.textContent).toContain('No results found.');
      }, { timeout: 5000 });
      expect(askRow()).toBeUndefined();
    }
    expect(assistantCalls()).toHaveLength(0);
  });
}

function atPath(root: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (typeof node !== 'object' || node === null) return undefined;
    return (node as Record<string, unknown>)[key];
  }, root);
}

function resolveColour(path: string, mode: '_light' | '_dark', visited = new Set<string>()): string {
  expect(visited.has(path)).toBe(false);
  const next = new Set(visited).add(path);
  let node = atPath(semanticTokens, path) ?? atPath({ colors }, path);
  if (typeof node === 'object' && node !== null && !('value' in node)) node = (node as Record<string, unknown>).DEFAULT;
  const value = atPath(node, 'value');
  const raw = typeof value === 'string' ? value : atPath(value, mode);
  if (typeof raw !== 'string' || !raw.length) throw new Error(`Unresolved colour ${ path } in ${ mode }`);
  const reference = /^\{(.+)\}$/.exec(raw);
  return reference ? resolveColour(reference[1], mode, next) : raw;
}

test('answerPanelResolvesTokensInBothColourModes', async() => {
  const SearchBarDesktop = await loadSearch(true);
  for (const mode of [ 'light', 'dark' ] as const) {
    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <Provider forcedTheme={ mode }><TestApp>{ children }</TestApp></Provider>
    );
    const { container, unmount } = baseRender(<SearchBarDesktop/>, { wrapper: Wrapper });
    await vi.waitFor(() => expect(document.documentElement.classList.contains(mode)).toBe(true));
    typeQuestion(container, 'What chain is this?');
    await vi.waitFor(() => expect(askRow()).toBeDefined());
    const warning = document.getElementById(askRow()!.getAttribute('aria-describedby')!)!;
    expect(warning.textContent).toBe(disclosure);
    expect(window.getComputedStyle(warning).color).toBe('var(--chakra-colors-text-primary)');
    fireEvent.click(askRow()!);
    await vi.waitFor(() => expect(document.body.textContent).toContain(answerText));
    const heading = Array.from(document.querySelectorAll('[role="heading"]')).find(el => el.textContent === 'ASK')!;
    const panel = heading.parentElement!;
    expect(window.getComputedStyle(panel).backgroundColor).toBe('var(--chakra-colors-raised)');
    expect(window.getComputedStyle(panel).color).toBe('var(--chakra-colors-text-primary)');
    const disclaimer = Array.from(panel.querySelectorAll('p')).find(el => el.textContent?.startsWith('model output'))!;
    expect(window.getComputedStyle(disclaimer).color).toBe('var(--chakra-colors-text-muted)');
    for (const token of [ 'raised', 'text.primary', 'text.muted', 'hairline' ]) {
      expect(resolveColour(`colors.${ token }`, mode === 'light' ? '_light' : '_dark')).toMatch(/^#|^rgba?\(/);
    }
    unmount();
  }
}, 30_000);
