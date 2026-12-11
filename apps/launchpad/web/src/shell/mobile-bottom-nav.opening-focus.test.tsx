// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import MobileBottomNav from './mobile-bottom-nav';
import { clearNavigationSession, makeNavigationConfig } from './navigation-session.fixture';

vi.mock('next/image', async (importOriginal) => ({
  default: ((await importOriginal()) as { default: unknown }).default,
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The test document has no matchMedia; a phone-width implementation that never matches min-width queries.
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

/** Stand-in for an engine with a native modal dialog: showModal runs the dialog focusing steps. */
function emulateNativeDialog() {
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
    const target =
      this.querySelector<HTMLElement>('[autofocus]') ??
      this.querySelector<HTMLElement>('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    target?.focus();
  };
  proto.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  return () => {
    delete proto.showModal;
    delete proto.close;
  };
}

const engines: Array<[string, () => () => void]> = [
  ['contained dialog', () => () => {}],
  ['native modal dialog', emulateNativeDialog],
];

const mounted: Root[] = [];
async function render(pathname = '/') {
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
}
function unmountAll() {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
}
afterEach(() => {
  unmountAll();
  clearNavigationSession();
});

const sheet = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="More"]');
const moreButton = () =>
  document.querySelector<HTMLButtonElement>('nav[aria-label="Mobile navigation"] button[aria-label="More"]')!;
const titleOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('h2')!;
const closeButtonOf = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')!;
const tabbable = (scope: ParentNode) =>
  Array.from(
    scope.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')
  ).filter((element) => element.tabIndex >= 0 && !element.matches(':disabled'));
const tab = (shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
};

async function openSheet() {
  act(() => moreButton().focus());
  await act(async () => {
    moreButton().click();
  });
  return sheet()!;
}

/** The project's own stylesheet compiled for the given class names. */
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
function ruleFor(css: string, className: string) {
  const selector = `.${className.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)}`;
  const at = css.indexOf(selector);
  if (at < 0) return null;
  const open = css.indexOf('{', at);
  return { selector: css.slice(at, open).trim(), body: css.slice(open + 1, css.indexOf('}', open)) };
}

describe('More sheet opening focus', () => {
  for (const [engine, setup] of engines) {
    it(`moreSheetOpensWithFocusOnItsTitle (${engine})`, async () => {
      const restore = setup();
      try {
        await render('/');
        const dialog = await openSheet();
        const title = titleOf(dialog);
        expect(title.textContent).toBe('More');
        // Focus starts on the title, not on "Close menu".
        expect(document.activeElement).toBe(title);
        expect(document.activeElement).not.toBe(closeButtonOf(dialog));
        // Focusable by script only: the title is no Tab stop.
        expect(title.tabIndex).toBe(-1);
        expect(tabbable(dialog)).not.toContain(title);
        // The look stays: the handle on top, then the title row with its close button.
        const handle = dialog.firstElementChild as HTMLElement;
        expect(handle.getAttribute('aria-hidden')).toBe('true');
        expect(handle.className.split(/\s+/)).toEqual(expect.arrayContaining(['rounded-pill', 'h-1', 'w-12']));
        expect(handle.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(title.parentElement!.contains(closeButtonOf(dialog))).toBe(true);
        // The first Tab moves on to the first control, which is "Close menu".
        expect(tab().defaultPrevented).toBe(false);
        expect(tabbable(dialog)[0]).toBe(closeButtonOf(dialog));
        // Escape closes and focus returns to More.
        act(() => {
          dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        if (engine === 'native modal dialog') {
          act(() => {
            dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
          });
        }
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(moreButton());
        // The close button closes and focus returns to More.
        const again = await openSheet();
        expect(document.activeElement).toBe(titleOf(again));
        await act(async () => {
          closeButtonOf(again).click();
        });
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(moreButton());
      } finally {
        unmountAll();
        restore();
      }
    });
  }

  it('moreSheetOpensWithFocusOnItsTitle (a tap outside closes and returns focus to More)', async () => {
    await render('/');
    const dialog = await openSheet();
    const scrim = dialog.previousElementSibling as HTMLElement;
    expect(scrim.getAttribute('aria-hidden')).toBe('true');
    await act(async () => {
      scrim.click();
    });
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(moreButton());
  });

  it('moreSheetOpensWithFocusOnItsTitle (Tab cycles inside the native sheet)', async () => {
    const restore = emulateNativeDialog();
    try {
      await render('/');
      const dialog = await openSheet();
      const controls = tabbable(dialog);
      const first = controls[0];
      const last = controls[controls.length - 1];
      expect(first).toBe(closeButtonOf(dialog));
      expect(tab(true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
      expect(tab().defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    } finally {
      unmountAll();
      restore();
    }
  });

  it('moreSheetTitleDrawsNoOpeningRing', async () => {
    for (const [, setup] of engines) {
      const restore = setup();
      try {
        await render('/');
        const dialog = await openSheet();
        const title = titleOf(dialog);
        expect(document.activeElement).toBe(title);
        expect(title.tabIndex).toBe(-1);
        const classes = title.className.split(/\s+/).filter(Boolean);
        const css = await compiledCss(classes);
        const rules = classes.map((name) => ruleFor(css, name)).filter((rule) => rule !== null);
        // An unconditional, important declaration on the focused title overrides the page's ring.
        const unconditional = rules
          .filter((rule) => !rule.selector.includes(':'))
          .map((rule) => rule.body)
          .join(';');
        expect(unconditional).toMatch(/(?:^|;|\s)outline(?:-style)?:\s*none\s*!important/);
        expect(rules.map((rule) => rule.body).join(';')).not.toMatch(/box-shadow:|--tw-ring|--tw-shadow/);
        // Keyboard focus on the controls keeps the page's ring.
        for (const control of tabbable(dialog)) {
          const own = control.className.split(/\s+/).filter(Boolean);
          const controlCss = await compiledCss(own);
          const body = own.map((name) => ruleFor(controlCss, name)?.body ?? '').join(';');
          expect(body).not.toMatch(/outline(?:-style)?:\s*none/);
        }
      } finally {
        unmountAll();
        restore();
      }
    }
  });
});
