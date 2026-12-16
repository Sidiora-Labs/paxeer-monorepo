// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { getMessages } from '@/lib/locale/messages';
import { CURRENCY_RATES_EVENT } from '@/lib/currency';
import { usePortfolioWords, type PortfolioWords } from './words';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let words: PortfolioWords;
let secondWords: PortfolioWords;
let locale: ReturnType<typeof useLocale>;

function WordsProbe() {
  words = usePortfolioWords();
  secondWords = usePortfolioWords();
  return null;
}

function LocaleProbe() {
  locale = useLocale();
  return createElement(WordsProbe);
}

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
});

async function render(children: ReactNode) {
  await act(async () => root.render(children));
}

async function portfolio_words_identity_is_stable_across_renders() {
  await render(createElement(WordsProbe));
  const fallback = words;
  expect(secondWords).toBe(fallback);
  await render(createElement(WordsProbe));
  expect(words).toBe(fallback);
  expect(secondWords).toBe(fallback);
  expect(words.receive).toBe(getMessages('en').portfolio.receive);

  await render(createElement(LocaleProvider, { children: createElement(LocaleProbe) }));
  const english = words;
  expect(secondWords).toBe(english);
  await render(createElement(LocaleProvider, { children: createElement(LocaleProbe) }));
  expect(words).toBe(english);
  expect(secondWords).toBe(english);

  const revision = locale.currencyRevision;
  await act(async () => window.dispatchEvent(new Event(CURRENCY_RATES_EVENT)));
  expect(locale.currencyRevision).toBe(revision + 1);
  expect(words).toBe(english);
  expect(secondWords).toBe(english);
}

async function portfolio_words_change_with_locale() {
  await render(createElement(LocaleProvider, { children: createElement(LocaleProbe) }));
  const english = words;
  await act(async () => locale.setLocale('es'));
  const spanish = words;
  expect(spanish).not.toBe(english);
  expect(secondWords).toBe(spanish);
  expect(spanish.receive).toBe(getMessages('es').portfolio.receive);
  expect(spanish.receive).not.toBe(english.receive);
  expect(spanish.historyFailed).toBe('No se pudo cargar el historial de valor.');
  expect(spanish.historyFailed).not.toBe(english.historyFailed);
  await render(createElement(LocaleProvider, { children: createElement(LocaleProbe) }));
  expect(words).toBe(spanish);
  await act(async () => locale.setLocale('en'));
  expect(words).toBe(english);
  expect(secondWords).toBe(english);
}

test(
  portfolio_words_identity_is_stable_across_renders.name,
  portfolio_words_identity_is_stable_across_renders
);
test(portfolio_words_change_with_locale.name, portfolio_words_change_with_locale);
