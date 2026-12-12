// @vitest-environment jsdom
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import DocsLayout from '../layout';
import { DOC_LINKS } from '../doc-links';
import TermsPage, { metadata } from './page';
import TrademarkGuidelinesPage from '../trademark-guidelines/page';
import PlatformRulesModal from '@/ui/shared/platform-rules-modal';

const here = dirname(fileURLToPath(import.meta.url));
const NAME = 'Terms of Use';

function render(node: React.ReactNode): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(node);
  return host;
}

const textOf = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

test('termsAreNamedTermsOfUseEverywhere', () => {
  // The heading of the document.
  const page = render(<DocsLayout><TermsPage /></DocsLayout>);
  expect(textOf(page.querySelector('article.prose-legal h1'))).toBe(NAME);

  // Its tab title, through the root layout's title template.
  const layout = readFileSync(join(here, '../../layout.tsx'), 'utf8');
  const template = layout.match(/template:\s*'([^']+)'/)?.[1];
  expect(template).toBe('%s | incipio');
  expect(template!.replace('%s', String(metadata.title))).toBe(`${NAME} | incipio`);

  // The documents' navigation.
  expect(DOC_LINKS.find(link => link.href === '/docs/terms')?.label).toBe(NAME);
  expect(textOf(page.querySelector('aside nav a[href="/docs/terms"]'))).toBe(NAME);

  // The first-visit rules dialog's link to it.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<PlatformRulesModal />));
  try {
    const link = document.querySelector('[role="dialog"] a[href="/docs/terms"]');
    expect(link).not.toBeNull();
    // Its visible label; the screen-reader note about the new tab follows it.
    const label = link!.cloneNode(true) as Element;
    label.querySelectorAll('.sr-only').forEach(note => note.remove());
    expect(textOf(label)).toBe(NAME);
    expect(textOf(link)).toBe(`${NAME} (opens in a new tab)`);
  } finally {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
  }

  // Where another document refers to it.
  const trademarks = textOf(render(<TrademarkGuidelinesPage />).querySelector('article'));
  expect(trademarks).toContain(`our ${NAME}`);

  // No other name for the document is left in these places.
  for (const text of [textOf(page), trademarks, String(metadata.title)]) expect(text).not.toMatch(/terms of service/i);
});
