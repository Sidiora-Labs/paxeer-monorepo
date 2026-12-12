import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../../layout.tsx', import.meta.url), 'utf8'))![1];

test('coinDetailsHasItsTitle', async () => {
  const source = readFileSync(new URL('./layout.tsx', import.meta.url), 'utf8');
  // Metadata comes from a server layout: the page itself is a client component.
  expect(source).not.toMatch(/^\s*['"]use client['"]/);
  expect(readFileSync(new URL('./page.tsx', import.meta.url), 'utf8')).toMatch(/^\s*['"]use client['"]/);
  // The layout names no coin, so it reads nothing.
  expect(source).not.toMatch(/fetch|Operations|SdkClient|await/);

  const { default: Layout, metadata } = await import('./layout');
  expect(TEMPLATE.replace('%s', String(metadata.title))).toBe('Coin details | Sidiora Launch');
  expect(renderToStaticMarkup(<Layout><p>Coin details</p></Layout>)).toBe('<p>Coin details</p>');
});
