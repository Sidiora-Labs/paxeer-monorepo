import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import NotFound, { metadata } from './not-found';

const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('./layout.tsx', import.meta.url), 'utf8'))![1];

test('notFoundTitleNamesThePage', () => {
  expect(metadata.title).toBe('Page not found');
  expect(TEMPLATE.replace('%s', String(metadata.title))).toBe('Page not found | Sidiora Launch');

  const markup = renderToStaticMarkup(<NotFound />);
  expect(markup.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe('Page not found');
  expect(markup).toContain('We couldn&#x27;t find that page');
  expect(markup).toMatch(/<a[^>]*href="\/"[^>]*>.*Go home/);
});
