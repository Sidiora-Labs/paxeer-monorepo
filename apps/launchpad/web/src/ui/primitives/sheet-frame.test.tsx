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
import { connect } from 'wagmi/actions';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { clearNavigationSession, makeNavigationConfig } from '@/shell/navigation-session.fixture';

vi.mock('@/shell/auth-modal-store', () => ({ openAuthModal: vi.fn() }));
vi.mock('@/widgets/trading/trade-panel', () => ({
  default: () => <form aria-label="Trade"><button type="button">Buy</button></form>,
}));
vi.mock('next/image', async (importOriginal) => ({
  default: ((await importOriginal()) as { default: unknown }).default,
}));

const { Sheet } = await import('./sheet');
const { default: MobileBottomNav } = await import('@/shell/mobile-bottom-nav');
const { default: MobileTradeDrawer } = await import('@/widgets/trading/mobile-trade-drawer');

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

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

async function render(node: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(root);
  await act(async () => {
    root.render(node);
  });
  return container;
}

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

/** Loads markup rendered here into a real engine page, styled by the compiled stylesheet. */
async function enginePage(markup: string, viewport: { width: number; height: number }, extraClasses: string[] = []): Promise<Page> {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const classes = new Set(extraClasses);
  holder.querySelectorAll('[class]').forEach((element) => {
    for (const name of (element.getAttribute('class') ?? '').split(/\s+/)) if (name) classes.add(name);
  });
  const css = await compiledCss([...classes]);
  // A phone draws overlay scrollbars, so the page's stable scrollbar gutter takes no width there.
  const page = await browser.newPage({ viewport, isMobile: viewport.width < 768, hasTouch: viewport.width < 768 });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><style>*,*::before,*::after{animation:none!important;transition:none!important}</style></head><body>${markup}<span id="probe" style="background:var(--sl-surface-3);border-color:var(--sl-surface-3)"></span></body></html>`);
  // The engine page opens every dialog as the app does, as a modal in the top layer.
  await page.evaluate(() => {
    for (const dialog of Array.from(document.querySelectorAll('dialog'))) {
      dialog.removeAttribute('open');
      dialog.showModal();
    }
  });
  return page;
}

async function openSignInSheet() {
  await render(
    <Sheet open onClose={() => {}} title="Sign in" size="sm" footer={<button type="button">Continue</button>}>
      <p>Connect a wallet</p>
    </Sheet>
  );
  return document.querySelector('dialog')!.outerHTML;
}

async function openMoreSheet() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <WagmiProvider config={makeNavigationConfig()}>
      <QueryClientProvider client={queries}>
        <PathnameContext.Provider value="/">
          <MobileBottomNav />
        </PathnameContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>
  );
  await act(async () => {
    document.querySelector<HTMLButtonElement>('nav[aria-label="Mobile navigation"] button[aria-label="More"]')!.click();
  });
  return document.querySelector('dialog[aria-label="More"]')!.outerHTML;
}

async function openTradeDrawer() {
  const config = makeNavigationConfig();
  const container = await render(
    <WagmiProvider config={config}>
      <MobileTradeDrawer poolAddress="0x00000000000000000000000000000000000000b0" />
    </WagmiProvider>
  );
  await act(async () => { await connect(config, { connector: config.connectors[0] }); });
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-mobile-trade-cta="trade"] button')!.click();
  });
  return container.querySelector('#mobile-trade-drawer')!.outerHTML;
}

const handleOf = (markup: string) => {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  return holder.querySelector('[data-slot="sheet-handle"]');
};

/** Handle box in the engine, measured from the inside of the sheet's top hairline. */
async function measureHandle(page: Page, sheetSelector: string) {
  return page.evaluate((selector) => {
    const sheet = document.querySelector<HTMLElement>(selector)!;
    const handle = sheet.querySelector<HTMLElement>('[data-slot="sheet-handle"]')!;
    const frame = handle.closest<HTMLElement>('.sl-floating')!;
    const box = handle.getBoundingClientRect();
    const frameBox = frame.getBoundingClientRect();
    const style = getComputedStyle(handle);
    return {
      width: box.width,
      height: box.height,
      offset: box.top - frameBox.top - parseFloat(getComputedStyle(frame).borderTopWidth),
      centred: Math.abs(box.left + box.width / 2 - (frameBox.left + frameBox.width / 2)) < 1,
      background: style.backgroundColor,
      surface: getComputedStyle(document.getElementById('probe')!).backgroundColor,
      text: getComputedStyle(document.documentElement).getPropertyValue('--sl-text-faint').trim(),
      radius: parseFloat(style.borderTopLeftRadius),
    };
  }, sheetSelector);
}

test('sheetHandleIs48By4At12', async () => {
  const sheets = [
    ['sign-in sheet', await openSignInSheet(), 'dialog'],
    ['More sheet', await openMoreSheet(), 'dialog[aria-label="More"]'],
    ['trade drawer', await openTradeDrawer(), '#mobile-trade-drawer'],
  ] as const;
  const handles = sheets.map(([, markup]) => handleOf(markup));
  for (const [index, handle] of handles.entries()) expect(handle, sheets[index][0]).not.toBeNull();
  // One element: the same tag and the same class list in all three.
  const shapes = handles.map((handle) => `${handle!.tagName} ${handle!.getAttribute('class')}`);
  expect(new Set(shapes.map((shape) => shape.replace(/\s+md:hidden\b/, ''))).size).toBe(1);
  for (const [name, markup, selector] of sheets) {
    const page = await enginePage(markup, PHONE);
    try {
      const handle = await measureHandle(page, selector);
      expect({ name, width: handle.width, height: handle.height, offset: handle.offset, centred: handle.centred }).toEqual({
        name, width: 48, height: 4, offset: 12, centred: true,
      });
      expect(handle.radius, name).toBeGreaterThanOrEqual(2);
      // A surface colour one step above the sheet, not a text colour.
      expect(handle.background, name).toBe(handle.surface);
    } finally {
      await page.close();
    }
  }
  // The primitive's handle belongs to phone widths only.
  const page = await enginePage(sheets[0][1], DESKTOP);
  try {
    const shown = await page.evaluate(() => getComputedStyle(document.querySelector('[data-slot="sheet-handle"]')!).display);
    expect(shown).toBe('none');
  } finally {
    await page.close();
  }
});

test('sheetCornersAre22', async () => {
  const tokens = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
  expect(tokens).toMatch(/--sl-radius-sheet:\s*1\.375rem;/);
  const sheets = [
    ['sign-in sheet', await openSignInSheet(), 'dialog'],
    ['More sheet', await openMoreSheet(), 'dialog[aria-label="More"]'],
    ['trade drawer', await openTradeDrawer(), '#mobile-trade-drawer > .sl-floating'],
  ] as const;
  for (const [name, markup, selector] of sheets) {
    const page = await enginePage(markup, PHONE);
    try {
      const corners = await page.evaluate((target) => {
        const style = getComputedStyle(document.querySelector(target)!);
        return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
      }, selector);
      expect({ name, corners }).toEqual({ name, corners: ['22px', '22px', '0px', '0px'] });
    } finally {
      await page.close();
    }
  }
});

test('phoneSheetHasSixteenPxSides', async () => {
  const markup = await openSignInSheet();
  const page = await enginePage(markup, PHONE);
  try {
    const span = await page.evaluate(() => {
      const frame = document.querySelector('dialog')!.getBoundingClientRect();
      return { left: frame.left, width: frame.width, bottom: frame.bottom };
    });
    // The sheet spans the phone from edge to edge and sits on its bottom edge.
    expect(span).toEqual({ left: 0, width: PHONE.width, bottom: PHONE.height });
    const sides = await page.evaluate(() => {
      const dialog = document.querySelector('dialog')!;
      const frame = dialog.getBoundingClientRect();
      const border = parseFloat(getComputedStyle(dialog).borderLeftWidth);
      return Array.from(dialog.children)
        .filter((child) => child.getAttribute('data-slot') !== 'sheet-handle')
        .map((child) => {
          const style = getComputedStyle(child);
          const box = child.getBoundingClientRect();
          return {
            left: box.left - frame.left - border + parseFloat(style.paddingLeft),
            right: frame.right - border - box.right + parseFloat(style.paddingRight),
          };
        });
    });
    // Title row, content and footer all start and end 16 px inside the sheet.
    expect(sides).toHaveLength(3);
    for (const side of sides) expect(side).toEqual({ left: 16, right: 16 });
  } finally {
    await page.close();
  }
});

test('popoverKeepsItsHairline', async () => {
  const menu = '<div class="sl-popover sl-floating rounded-md p-1" popover="manual" id="menu" role="menu"><button type="button">Copy</button></div>';
  const panel = '<dialog class="sl-popover sl-floating rounded-md p-3" id="panel"><p>Settings</p></dialog>';
  const plain = '<div class="sl-popover" popover="manual" id="plain">Plain</div>';
  const page = await enginePage(menu + panel + plain, DESKTOP);
  try {
    const edges = await page.evaluate(() => {
      (document.getElementById('menu') as HTMLElement).showPopover();
      (document.getElementById('plain') as HTMLElement).showPopover();
      const hairline = getComputedStyle(document.getElementById('probe')!).borderTopColor;
      const edge = (id: string) => {
        const style = getComputedStyle(document.getElementById(id)!);
        return { width: style.borderTopWidth, style: style.borderTopStyle, colour: style.borderTopColor, radius: style.borderTopLeftRadius, hairline };
      };
      return { menu: edge('menu'), panel: edge('panel'), plain: edge('plain') };
    });
    for (const name of ['menu', 'panel'] as const) {
      expect({ name, ...edges[name] }).toEqual({ name, width: '1px', style: 'solid', colour: edges[name].hairline, radius: '16px', hairline: edges[name].hairline });
    }
    // A bare popover layer still drops the engine's own medium border.
    expect(edges.plain.width).toBe('0px');
  } finally {
    await page.close();
  }
});
