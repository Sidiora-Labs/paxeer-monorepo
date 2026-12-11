import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/terminal',
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const { default: TerminalFrame } = await import('./frame');

it('r123TerminalToolbarNamesItsPasteAndSearchControls', () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TerminalFrame center={<p>view</p>} />
    </QueryClientProvider>,
  );
  const header = /<header[^>]*>(.*?)<\/header>/s.exec(html)?.[1] ?? '';
  const visibleText = (icon: string) => {
    const match = new RegExp(`<button[^>]*>((?:(?!</button>).)*lucide-${icon}(?:(?!</button>).)*)</button>`, 's').exec(header)?.[1] ?? '';
    return match
      .replace(/<span class="sr-only">.*?<\/span>/g, '')
      .replace(/<[^>]+>/g, '')
      .trim();
  };
  // The shell's top bar carries the same clipboard and search icons, unlabelled; the terminal's
  // pair, by its visible words, says what it acts on.
  expect(visibleText('clipboard-paste')).toBe('Paste CA');
  expect(visibleText('search')).toBe('Search pairs');
});
