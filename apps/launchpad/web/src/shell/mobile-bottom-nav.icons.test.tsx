// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { COLOR_MODE_STORAGE_KEY } from '@/core/app-foundation/color-mode';
import MobileBottomNav from './mobile-bottom-nav';
import { clearNavigationSession, makeNavigationConfig } from './navigation-session.fixture';

beforeAll(() => {
  applySurfaceTestStyle();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
});

const mounted: Root[] = [];
async function render(pathname: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(root);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <WagmiProvider config={makeNavigationConfig()}>
        <QueryClientProvider client={queries}>
          <PathnameContext.Provider value={pathname}>
            <MobileBottomNav />
          </PathnameContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  });
  return container;
}

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  clearNavigationSession();
  document.body.innerHTML = '';
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-color-mode');
});

const nav = () => document.querySelector('nav[aria-label="Mobile navigation"]') as HTMLElement;
const targets = () => Array.from(nav().querySelectorAll<HTMLElement>('a, button'));
const classes = (element: Element | null | undefined) =>
  (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

describe('bottom navigation, icons only', () => {
  it('five 20 px icons with no words, each named and titled, evenly spread', async () => {
    await render('/');
    const items = targets();
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual(['Home', 'Explore', 'Create', 'Bounties', 'More']);
    for (const item of items) {
      expect(item.textContent?.trim()).toBe('');
      expect(item.getAttribute('title')).toBe(item.getAttribute('aria-label'));
      const icon = item.querySelector('svg')!;
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(classes(icon)).toContain('size-icon-lg');
      expect(classes(item.closest('li'))).toContain('flex-1');
    }
    // Create is one destination like the others: no accent disc.
    expect(nav().querySelector('[class~="bg-accent"]')).toBeNull();
  });

  it('the current destination is filled in the accent; the others are line icons in the muted text colour', async () => {
    await render('/explore');
    const [home, explore, create, bounties, more] = targets();
    expect(explore.getAttribute('aria-current')).toBe('page');
    expect(classes(explore)).toContain('text-accent');
    expect(explore.querySelector('svg')!.hasAttribute('data-filled')).toBe(true);
    for (const item of [home, create, bounties, more]) {
      expect(classes(item)).toContain('text-text-muted');
      expect(classes(item)).not.toContain('text-text');
      expect(item.querySelector('svg')!.hasAttribute('data-filled')).toBe(false);
    }
  });

  it('More is filled in the accent when the current route lives in its sheet', async () => {
    await render('/leaderboard');
    const more = targets().at(-1)!;
    expect(classes(more)).toContain('text-accent');
    expect(more.querySelector('svg')!.hasAttribute('data-filled')).toBe(true);
  });

  it('the bar is 56 px plus the safe area, one step lighter than the page, with a hairline on top', async () => {
    await render('/');
    expect(classes(nav())).toEqual(expect.arrayContaining(['sl-mobile-destinations', 'border-t', 'border-surface-3']));
    // jsdom drops env() from inline styles, so the safe-area padding is read from the source.
    const source = readFileSync(join(process.cwd(), 'src/shell/mobile-bottom-nav.tsx'), 'utf8');
    expect(source).toMatch(/aria-label="Mobile navigation"[\s\S]{0,300}paddingBottom: 'env\(safe-area-inset-bottom, 0rem\)'/);
    expect(classes(nav().querySelector('ul'))).toEqual(expect.arrayContaining(['h-bottom-nav', 'justify-around']));
  });
});

describe('More sheet, colour mode for visitors', () => {
  it('offers the colour mode choice that the bar account icon used to hold', async () => {
    await render('/');
    await act(async () => nav().querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click());
    const sheet = document.querySelector<HTMLElement>('[role="dialog"][aria-label="More"]')!;
    const choices = sheet.querySelector('[role="radiogroup"][aria-label="Colour mode"]')!;
    expect([...choices.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Dark', 'Light', 'Device']);
    await act(async () => (choices.querySelectorAll('button')[1] as HTMLButtonElement).click());
    expect(document.documentElement.dataset.colorMode).toBe('light');
    expect(window.localStorage.getItem(COLOR_MODE_STORAGE_KEY)).toBe('light');
  });
});
