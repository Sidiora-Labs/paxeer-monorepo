// @vitest-environment jsdom
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { compile } from 'tailwindcss';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { clearNavigationSession, makeNavigationConfig } from '@/shell/navigation-session.fixture';
import { SIGN_IN_FRAME_CLASS } from '@/shell/sign-in-layout';

vi.mock('next/image', async (importOriginal) => ({
  default: ((await importOriginal()) as { default: unknown }).default,
}));

const { Sheet } = await import('./sheet');
const { default: MobileBottomNav } = await import('@/shell/mobile-bottom-nav');

const PHONES = [
  { width: 390, height: 844 },
  { width: 390, height: 600 },
];
const DESKTOP = { width: 1440, height: 900 };
/** A home indicator's inset, as a notched phone reports it. */
const INSET = 34;

let browser: Browser;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

const mounted: Root[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  clearNavigationSession();
  document.body.innerHTML = '';
});

/** The project's own stylesheet (globals.css with the real tokens.css) compiled for the given class names. */
async function compiledCss(classes: string[]) {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));
  const appDir = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDir, 'globals.css'), 'utf8'), {
    base: appDir,
    loadStylesheet: async (id: string, base: string) => {
      const path =
        id === 'tailwindcss'
          ? join(tailwindDir, 'index.css')
          : id.startsWith('tailwindcss/')
            ? join(tailwindDir, id.slice('tailwindcss/'.length))
            : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
  });
  return compiler.build(classes);
}

type Sheets = 'plain' | 'sign-in';

/**
 * The real bottom navigation with a shared Sheet open over it, rendered here. `plain` is the
 * frame as the account panels and the colour mode use it; `sign-in` adds the sign-in frame class.
 */
async function sheetOverNavigation(kind: Sheets) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(root);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <WagmiProvider config={makeNavigationConfig()}>
        <QueryClientProvider client={queries}>
          <PathnameContext.Provider value="/">
            <MobileBottomNav />
            <Sheet open onClose={() => {}} title="Sign in" size="sm"
              className={kind === 'sign-in' ? SIGN_IN_FRAME_CLASS : undefined}
              footer={<button type="button">Continue</button>}>
              <p>Connect a wallet</p>
            </Sheet>
          </PathnameContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  });
  return document.body.innerHTML;
}

/**
 * Loads the markup into a real engine page under the compiled stylesheet, below a page long
 * enough to scroll. `modal` opens the dialog in the top layer as the app does; `contained`
 * keeps the open attribute and the scrim, as the path for engines without a modal dialog.
 */
async function enginePage(
  markup: string,
  viewport: { width: number; height: number },
  path: 'modal' | 'contained',
  inset = 0,
  scrollY = 1200
): Promise<Page> {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const classes = new Set<string>();
  holder.querySelectorAll('[class]').forEach((element) => {
    for (const name of (element.getAttribute('class') ?? '').split(/\s+/)) if (name) classes.add(name);
  });
  const css = await compiledCss([...classes]);
  const phone = viewport.width < 768;
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone });
  if (inset) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { bottom: inset } } as never);
  }
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>${css}</style><style>*,*::before,*::after{animation:none!important;transition:none!important}</style></head><body><div style="height:3000px">Page</div>${markup}</body></html>`);
  await page.evaluate(({ contained, scroll }) => {
    for (const dialog of Array.from(document.querySelectorAll('dialog'))) {
      if (contained) continue;
      dialog.removeAttribute('open');
      dialog.showModal();
    }
    window.scrollTo(0, scroll);
  }, { contained: path === 'contained', scroll: scrollY });
  return page;
}

async function measureSheet(page: Page) {
  return page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('dialog.sl-sheet')!;
    const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile navigation"]')!;
    const style = getComputedStyle(sheet);
    const box = sheet.getBoundingClientRect();
    const scrim = (element: Element | null) =>
      !!element && element.matches('[aria-hidden="true"].fixed.inset-0') && element.nextElementSibling === sheet;
    const navShows = Array.from(nav.querySelectorAll('a, button')).filter((target) => {
      const rect = target.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !(hit && (sheet.contains(hit) || scrim(hit)));
    }).length;
    return {
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      width: box.width,
      height: box.height,
      position: style.position,
      cssBottom: style.bottom,
      marginBottom: style.marginBottom,
      zIndex: style.zIndex,
      navZIndex: getComputedStyle(nav).zIndex,
      navDisplay: getComputedStyle(nav).display,
      navShows,
      paddingBottom: style.paddingBottom,
      maxHeight: style.maxHeight,
      radius: style.borderTopLeftRadius,
    };
  });
}

test('phoneSheetReachesTheBottomEdge', async () => {
  for (const kind of ['plain', 'sign-in'] as const) {
    const markup = await sheetOverNavigation(kind);
    for (const viewport of PHONES) {
      for (const path of ['modal', 'contained'] as const) {
        const page = await enginePage(markup, viewport, path);
        try {
          const sheet = await measureSheet(page);
          const name = `${kind} sheet, ${path}, ${viewport.width}x${viewport.height}`;
          // Fixed to the screen, on its bottom edge, edge to edge, with no bottom offset or margin.
          expect({ name, position: sheet.position, bottom: sheet.bottom, cssBottom: sheet.cssBottom, marginBottom: sheet.marginBottom, left: sheet.left, width: sheet.width })
            .toEqual({ name, position: 'fixed', bottom: viewport.height, cssBottom: '0px', marginBottom: '0px', left: 0, width: viewport.width });
          // Above the navigation in the stacking order, and nothing of the navigation shows.
          expect(Number(sheet.zIndex), name).toBeGreaterThan(Number(sheet.navZIndex));
          expect(sheet.navDisplay, name).not.toBe('none');
          expect(sheet.navShows, name).toBe(0);
          // The drawer token caps it, measured from the bottom edge.
          expect(sheet.height, name).toBeLessThanOrEqual(viewport.height * 0.85 + 0.5);
        } finally {
          await page.close();
        }
      }
    }
    for (const root of mounted.splice(0)) act(() => root.unmount());
    clearNavigationSession();
    document.body.innerHTML = '';
  }
});

test('phoneSheetPadsTheSafeArea', async () => {
  for (const kind of ['plain', 'sign-in'] as const) {
    const markup = await sheetOverNavigation(kind);
    for (const viewport of PHONES) {
      const page = await enginePage(markup, viewport, 'modal', INSET);
      try {
        const name = `${kind} sheet, ${viewport.width}x${viewport.height}`;
        const sheet = await measureSheet(page);
        expect({ name, bottom: sheet.bottom, paddingBottom: sheet.paddingBottom }).toEqual({ name, bottom: viewport.height, paddingBottom: `${INSET}px` });
        // The last part of the frame (its footer) ends above the home indicator.
        const lastBottom = await page.evaluate(() => {
          const sheet = document.querySelector('dialog.sl-sheet')!;
          return sheet.lastElementChild!.getBoundingClientRect().bottom;
        });
        expect(lastBottom, name).toBeLessThanOrEqual(viewport.height - INSET);
      } finally {
        await page.close();
      }
    }
    for (const root of mounted.splice(0)) act(() => root.unmount());
    clearNavigationSession();
    document.body.innerHTML = '';
  }
  // From md up the frame is a centred dialog and takes no inset padding.
  const markup = await sheetOverNavigation('plain');
  const page = await enginePage(markup, DESKTOP, 'modal', INSET);
  try {
    expect((await measureSheet(page)).paddingBottom).toBe('0px');
  } finally {
    await page.close();
  }
});

test('sheetStaysACentredDialogFromMd', async () => {
  for (const kind of ['plain', 'sign-in'] as const) {
    const markup = await sheetOverNavigation(kind);
    // At the top of the page: the sign-in frame class positions the dialog against the page there.
    const page = await enginePage(markup, DESKTOP, 'modal', 0, 0);
    try {
      const sheet = await measureSheet(page);
      expect(sheet.navDisplay, kind).toBe('none');
      // Centred across the page; the page keeps a stable scrollbar gutter (15 px) on one side.
      expect(Math.abs(sheet.left + sheet.width / 2 - DESKTOP.width / 2), kind).toBeLessThanOrEqual(8);
      expect(Math.abs(sheet.top + sheet.height / 2 - DESKTOP.height / 2), kind).toBeLessThan(1);
      expect(sheet.bottom, kind).toBeLessThan(DESKTOP.height);
      expect(sheet.radius, kind).toBe('16px');
      expect(sheet.paddingBottom, kind).toBe('0px');
    } finally {
      await page.close();
    }
    for (const root of mounted.splice(0)) act(() => root.unmount());
    clearNavigationSession();
    document.body.innerHTML = '';
  }
});
