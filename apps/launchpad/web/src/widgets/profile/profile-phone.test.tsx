// @vitest-environment jsdom
/** Profile utility rows and the PnL date range at phone widths, laid out by a real browser with the project's own stylesheet. */
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 780 }];

let browser: Browser;
beforeAll(async () => {
  browser = await (process.env.PHONE_CHECK_ENGINE === 'webkit' ? webkit : chromium).launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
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

/** Opens the markup at a phone viewport; `PHONE_CHECK_SHOTS` names a folder for a frame of it. */
async function phonePage(markup: string, viewport: (typeof PHONES)[number], shot?: string): Promise<Page> {
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body class="bg-canvas text-text">${markup}</body></html>`);
  const folder = process.env.PHONE_CHECK_SHOTS;
  if (folder && shot) {
    mkdirSync(folder, { recursive: true });
    await page.screenshot({ path: join(folder, `${shot}-${viewport.width}.png`), fullPage: true });
  }
  return page;
}

function report(name: string, value: unknown) {
  if (process.env.PHONE_CHECK_REPORT) console.info(`${name} ${process.env.PHONE_CHECK_ENGINE ?? 'chromium'} ${JSON.stringify(value)}`);
}


const me = '0x' + 'e5'.repeat(20);
vi.mock('./use-account-session', () => ({ useAccountSession: () => ({ session: null, authenticating: false, authenticate: async () => {} }) }));
vi.mock('./use-private-account-query', () => ({
  usePrivateAccountQuery: () => ({ owner: true, session: null, status: 'pending', isPending: false, isError: false, data: undefined, error: null, refetch: async () => {} }),
}));
vi.mock('../pnl/share-pnl-button', () => ({ default: () => null }));

const { UtilityRows } = await import('./utility-rows');
const { default: PositionsTab } = await import('./positions-tab');

function render(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return `<div class="px-4 py-4 flex flex-col gap-3">${renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>)}</div>`;
}

async function profileUtilityHeadersKeepTheirLine() {
  const markup = render(<><UtilityRows wallet={me} isOwner /><PositionsTab walletAddress={me} canShare={false} defaultOpen /></>);
  for (const viewport of PHONES) {
    const view = await phonePage(markup, viewport, 'profile-empty');
    const result = await view.evaluate(() => {
      const range = document.createRange();
      const textHeight = (node: Element) => { range.selectNodeContents(node); return range.getBoundingClientRect().height; };
      const titles = [...document.querySelectorAll<HTMLElement>('li p')].filter(node => node.textContent === 'Cashback' || node.textContent === 'Callout history');
      const fields = ['From (UTC)', 'To (UTC)'].map(label => [...document.querySelectorAll('label')].find(node => node.textContent === label)!.parentElement!);
      return {
        headers: titles.map(title => ({
          title: title.textContent,
          // The title's line against its text; the title block (title over caption) against its two lines.
          line: Math.round(title.getBoundingClientRect().height),
          text: Math.round(textHeight(title)),
          controls: title.parentElement!.querySelectorAll('button, a[href], [role="button"]').length,
          block: Math.round(title.parentElement!.getBoundingClientRect().height),
          lines: Math.round(title.getBoundingClientRect().height + title.nextElementSibling!.getBoundingClientRect().height),
        })),
        fieldGap: Math.round(fields[1].getBoundingClientRect().top - fields[0].getBoundingClientRect().bottom),
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    await view.close();
    report(`profile ${viewport.width}`, result);
    expect(result.page).toBe(0);
    expect(result.headers.map(header => header.title)).toEqual(['Callout history', 'Cashback']);
    for (const header of result.headers) {
      expect(header.controls, `${header.title}: no control inside the title line`).toBe(0);
      expect(header.line, `${header.title} line`).toBeLessThanOrEqual(header.text + 2);
      expect(header.block, `${header.title} block`).toBe(header.lines);
    }
    // The two date fields stack 12 px apart in the one-column grid.
    expect(result.fieldGap).toBe(12);
  }
}

test('profileUtilityHeadersKeepTheirLine', profileUtilityHeadersKeepTheirLine, 90_000);
