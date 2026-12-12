import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];
const LAYOUT = new URL('./layout.tsx', import.meta.url);

test('authCallbackHasItsTitle', async () => {
  // The page is a client component: its title comes from the layout beside it.
  expect(existsSync(LAYOUT)).toBe(true);
  const layout = (await import(/* @vite-ignore */ LAYOUT.href)) as { metadata?: { title?: unknown }; default?: (props: { children: string }) => unknown };
  expect(layout.metadata?.title).toBe('Email sign-in');
  expect(TEMPLATE.replace('%s', String(layout.metadata?.title))).toBe('Email sign-in | Sidiora Launch');
  // The layout adds nothing around the page.
  expect(layout.default?.({ children: 'page' })).toBe('page');
});
