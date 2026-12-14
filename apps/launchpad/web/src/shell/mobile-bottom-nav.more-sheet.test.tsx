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
import { clearNavigationSession, makeNavigationConfig } from './navigation-session.fixture';

vi.mock('next/image', async (importOriginal) => ({
  default: ((await importOriginal()) as { default: unknown }).default,
}));

const { default: MobileBottomNav } = await import('./mobile-bottom-nav');

const PHONE = { width: 390, height: 844 };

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

async function openMoreSheet() {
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
          </PathnameContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  });
  await act(async () => {
    document.querySelector<HTMLButtonElement>('nav[aria-label="Mobile navigation"] button[aria-label="More"]')!.click();
  });
  return document.querySelector<HTMLDialogElement>('dialog[aria-label="More"]')!;
}

async function enginePage(markup: string): Promise<Page> {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const classes = new Set<string>();
  holder.querySelectorAll('[class]').forEach((element) => {
    for (const name of (element.getAttribute('class') ?? '').split(/\s+/)) if (name) classes.add(name);
  });
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><style>*,*::before,*::after{animation:none!important;transition:none!important}</style></head><body>${markup}<span id="probe" class="text-text"></span></body></html>`);
  await page.evaluate(() => {
    for (const dialog of Array.from(document.querySelectorAll('dialog'))) {
      dialog.removeAttribute('open');
      dialog.showModal();
    }
  });
  return page;
}

test('moreSheetCaptionIsSentenceCase', async () => {
  const sheet = await openMoreSheet();
  const captions = Array.from(sheet.querySelectorAll('section[aria-label] > h3'));
  const resources = captions.find((caption) => caption.textContent === 'Resources');
  expect(resources, 'the Resources caption').toBeTruthy();
  for (const caption of captions) {
    expect(caption.className).not.toMatch(/\buppercase\b|\btracking-/);
  }
  const page = await enginePage(document.body.innerHTML);
  try {
    const looks = await page.evaluate(() => {
      const primary = getComputedStyle(document.getElementById('probe')!).color;
      return Array.from(document.querySelectorAll('dialog[aria-label="More"] section[aria-label] > h3')).map((caption) => {
        const style = getComputedStyle(caption);
        return { text: (caption as HTMLElement).innerText, transform: style.textTransform, size: style.fontSize, spacing: style.letterSpacing, primary: style.color === primary, weight: style.fontWeight };
      });
    });
    expect(looks.find((look) => look.text === 'Resources')).toBeTruthy();
    for (const look of looks) {
      // Drawn as written: sentence case, 14 px, semibold, no tracking.
      expect(look).toEqual({ text: look.text, transform: 'none', size: '14px', spacing: 'normal', primary: true, weight: '600' });
      expect(look.text).toMatch(/^[A-Z][^A-Z]*$/);
    }
  } finally {
    await page.close();
  }
});

test('moreSheetListSharesTheTitleInset', async () => {
  await openMoreSheet();
  const page = await enginePage(document.body.innerHTML);
  try {
    const insets = await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('dialog[aria-label="More"]')!;
      const edge = sheet.getBoundingClientRect().left + parseFloat(getComputedStyle(sheet).borderLeftWidth);
      const from = (element: Element | Range) => Math.round((element.getBoundingClientRect().left - edge) * 10) / 10;
      const title = sheet.querySelector('h2')!;
      const textStart = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return from(range);
      };
      return {
        title: textStart(title),
        // Each row's leading icon, where the row's content starts.
        rows: Array.from(sheet.querySelectorAll('section[aria-label] li a > svg:first-child')).map(from),
        captions: Array.from(sheet.querySelectorAll('section[aria-label] > h3')).map(textStart),
      };
    });
    expect(insets.title).toBe(16);
    expect(insets.rows.length).toBeGreaterThan(0);
    for (const row of insets.rows) expect(row).toBe(insets.title);
    for (const caption of insets.captions) expect(caption).toBe(insets.title);
  } finally {
    await page.close();
  }
});
