// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';

let currentPath: string | null = '/';
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => currentPath,
}));

const { default: PlatformRulesModal, RULES_AGREED_KEY } = await import('./platform-rules-modal');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
function mount(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return { root, container };
}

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

beforeEach(() => {
  currentPath = '/';
  window.localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  window.dispatchEvent(new Event('resize'));
});
function unmountAll() {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
}
afterEach(() => {
  unmountAll();
  window.localStorage.clear();
});

const dialogOf = () => document.querySelector<HTMLElement>('[role="dialog"]');
const cta = () =>
  Array.from(document.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('I understand')
  )!;
const policyLinks = () =>
  Array.from(dialogOf()!.querySelectorAll<HTMLAnchorElement>('a[href]')).filter((link) =>
    /^\/docs\/(terms|privacy)$/.test(link.getAttribute('href') ?? '')
  );
const tab = (shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
};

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

/** Declarations of the utility rule generated for one class name. */
function ruleFor(css: string, className: string) {
  const selector = `.${className.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)}`;
  const at = css.indexOf(selector);
  if (at < 0) return null;
  const open = css.indexOf('{', at);
  return { selector: css.slice(at, open).trim(), body: css.slice(open + 1, css.indexOf('}', open)), before: css.slice(0, at) };
}

/** True when the generated rule sits inside the open `max-md` (phone) media block. */
function insidePhoneMedia(before: string) {
  const at = before.lastIndexOf('@media (width < 48rem)');
  if (at < 0) return false;
  const segment = before.slice(at);
  return segment.split('{').length > segment.split('}').length;
}

describe('first-visit rules dialog review findings', () => {
  it('rulesDialogLinksOpenReadableDocument', () => {
    const { root } = mount(<PlatformRulesModal />);
    const links = policyLinks();
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/docs/terms', '/docs/privacy']);
    for (const link of links) {
      // The document opens beside the dialog instead of underneath it.
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel') ?? '').toMatch(/\bnoopener\b/);
      expect(link.textContent).toMatch(/opens in a new tab/i);
    }

    // The document itself is readable: the dialog does not cover the policy pages.
    for (const path of ['/docs/terms', '/docs/privacy', '/docs']) {
      currentPath = path;
      act(() => root.render(<PlatformRulesModal />));
      expect(dialogOf()).toBeNull();
    }
    // Leaving the documents without agreeing brings the dialog back.
    currentPath = '/';
    act(() => root.render(<PlatformRulesModal />));
    expect(dialogOf()).not.toBeNull();
    expect(window.localStorage.getItem(RULES_AGREED_KEY)).toBeNull();
  });

  for (const [engine, setup] of engines) {
    it(`rulesDialogFocusStartsOnHeading (${engine})`, () => {
      const restore = setup();
      try {
        mount(<PlatformRulesModal />);
        const dialog = dialogOf()!;
        const heading = document.getElementById('platform-rules-title')!;
        expect(document.activeElement).toBe(heading);
        expect(heading.tabIndex).toBe(-1);
        // A programmatically focused heading shows no keyboard ring before any key press.
        expect(heading.className).toMatch(/\boutline-none\b/);

        const [terms] = policyLinks();
        const agree = cta();
        // Tab from the heading reaches the first control, never the page behind.
        expect(tab().defaultPrevented).toBe(false);
        terms.focus();
        // Shift+Tab from the first control wraps to the primary action.
        expect(tab(true).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(agree);
        // Tab from the primary action wraps to the first control.
        expect(tab().defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(terms);
        // Shift+Tab from the heading stays in the dialog as well.
        heading.focus();
        expect(tab(true).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(agree);
        expect(dialog.contains(document.activeElement)).toBe(true);
      } finally {
        unmountAll();
        restore();
      }
    });

    it(`rulesDialogRestoresFocusAfterAgree (${engine})`, () => {
      const restore = setup();
      try {
        // Page load: nothing in the page holds focus, so focus lands on the main content.
        mount(
          <>
            <main id="main-content" tabIndex={-1}>
              <button type="button">page control</button>
            </main>
            <PlatformRulesModal />
          </>
        );
        const main = document.getElementById('main-content')!;
        act(() => cta().click());
        expect(dialogOf()).toBeNull();
        expect(document.activeElement).toBe(main);

        // When a page control held focus before the dialog opened, focus goes back to it.
        unmountAll();
        window.localStorage.clear();
        const page = document.createElement('button');
        page.textContent = 'page control';
        document.body.appendChild(page);
        try {
          page.focus();
          mount(<PlatformRulesModal />);
          expect(document.activeElement).not.toBe(page);
          act(() => cta().click());
          expect(document.activeElement).toBe(page);
        } finally {
          page.remove();
        }
      } finally {
        unmountAll();
        restore();
      }
    });
  }

  it('rulesDialogPolicyLinksAre44pxTargets', async () => {
    mount(<PlatformRulesModal />);
    const links = policyLinks();
    expect(links).toHaveLength(2);
    const tokens = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
    expect(tokens).toMatch(/--sl-touch-target-min:\s*2\.75rem;/);
    for (const link of links) {
      const classes = link.className.split(/\s+/);
      const css = await compiledCss(classes);
      const declarations = classes
        .map((name) => ruleFor(css, name))
        .filter((rule) => rule?.selector.endsWith('::after'))
        .map((rule) => rule!.body)
        .join(';');
      // 2.75rem is 44px: the link's hit area reaches the touch-target minimum in both dimensions.
      expect(declarations).toMatch(/min-height:\s*var\(--sl-touch-target-min\)/);
      expect(declarations).toMatch(/min-width:\s*var\(--sl-touch-target-min\)/);
      expect(declarations).toMatch(/position:\s*absolute/);
    }
  });

  it('policy links are inline text with an extended hit area', async () => {
    mount(<PlatformRulesModal />);
    const links = policyLinks();
    expect(links).toHaveLength(2);
    const lastRule = dialogOf()!.querySelector('ul')!.lastElementChild!.querySelector('p')!;
    expect(lastRule.textContent).toMatch(/^By continuing/);
    for (const link of links) {
      // The links sit in the last rule's text run, like any other inline word.
      expect(link.parentElement).toBe(lastRule);
      const classes = link.className.split(/\s+/).filter(Boolean);
      const css = await compiledCss(classes);
      const rules = classes.map((name) => ruleFor(css, name)).filter((rule) => rule !== null);
      const own = rules
        .filter((rule) => !rule.selector.includes(':'))
        .map((rule) => rule.body)
        .join(';');
      const after = rules
        .filter((rule) => rule.selector.endsWith('::after'))
        .map((rule) => rule.body)
        .join(';');
      // The link box itself keeps the line: no inline box, no own size, one fragment per link.
      expect(own).not.toMatch(/display:(?!\s*inline\s*;)/);
      expect(own).not.toMatch(/(?:^|;|\s)(?:min-|max-)?(?:height|width|block-size|inline-size):/);
      expect(own).not.toMatch(/(?:padding|margin)(?:-block|-top|-bottom)?:/);
      expect(own).not.toMatch(/vertical-align:/);
      expect(own).toMatch(/position:\s*relative/);
      expect(own).toMatch(/white-space:\s*nowrap/);
      // The pointer and touch area is an absolutely positioned pseudo-element centred on the text.
      expect(after).toMatch(/content:/);
      expect(after).toMatch(/position:\s*absolute/);
      expect(after).toMatch(/min-height:\s*var\(--sl-touch-target-min\)/);
      expect(after).toMatch(/min-width:\s*var\(--sl-touch-target-min\)/);
      expect(after).toMatch(/(?:^|;|\s)width:\s*100%/);
      expect(after).toMatch(/(?:^|;|\s)top:\s*calc\(1 \/ 2 \* 100%\)/);
      expect(after).toMatch(/(?:^|;|\s)left:\s*calc\(1 \/ 2 \* 100%\)/);
      expect(after).toMatch(/--tw-translate-x:\s*calc\(calc\(1 \/ 2 \* 100%\) \* -1\)/);
      expect(after).toMatch(/--tw-translate-y:\s*calc\(calc\(1 \/ 2 \* 100%\) \* -1\)/);
    }
  });

  it('opening focus draws no ring on the heading', async () => {
    const globals = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    // The page draws an unlayered ring on :focus-visible, which a plain layered utility cannot undo.
    expect(globals).toMatch(/(?:^|\n):focus-visible\s*\{[^}]*outline:/);
    for (const [, setup] of engines) {
      const restore = setup();
      try {
        mount(<PlatformRulesModal />);
        const dialog = dialogOf()!;
        const heading = document.getElementById('platform-rules-title')!;
        // The same element takes focus on open, and it still names the dialog.
        expect(document.activeElement).toBe(heading);
        expect(dialog.getAttribute('aria-labelledby')).toBe('platform-rules-title');
        expect(heading.textContent?.trim()).toBe('Platform rules');

        const classes = heading.className.split(/\s+/).filter(Boolean);
        const css = await compiledCss(classes);
        const rules = classes.map((name) => ruleFor(css, name)).filter((rule) => rule !== null);
        // An unconditional, important declaration on the focused element itself.
        const unconditional = rules
          .filter((rule) => !rule.selector.includes(':'))
          .map((rule) => rule.body)
          .join(';');
        expect(unconditional).toMatch(/(?:^|;|\s)outline(?:-style)?:\s*none\s*!important/);
        const all = rules.map((rule) => rule.body).join(';');
        expect(all).not.toMatch(/box-shadow:|--tw-ring|--tw-shadow/);

        // Keyboard focus on the links and the agree button keeps the page's ring.
        for (const control of [...policyLinks(), cta()]) {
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

  it('rulesDialogCoversPageOnPhone', async () => {
    expect(window.innerWidth).toBe(390);
    mount(<PlatformRulesModal />);
    const dialog = dialogOf()!;
    const classes = dialog.className.split(/\s+/).filter(Boolean);
    const css = await compiledCss(classes);
    const phone = classes
      .map((name) => ruleFor(css, name))
      .filter((rule) => rule && insidePhoneMedia(rule.before))
      .map((rule) => rule!.body)
      .join(';');
    // Below the md breakpoint (390px is a phone) the dialog fills the viewport edge to edge.
    expect(phone).toMatch(/(?:^|;|\s)width:\s*100%/);
    expect(phone).toMatch(/max-width:\s*100%/);
    expect(phone).toMatch(/(?:^|;|\s)height:\s*100dvh/);
    expect(phone).toMatch(/max-height:\s*100dvh/);
    expect(phone).toMatch(/margin:\s*0/);
    // Nothing of the page shows around the dialog: its backdrop is the opaque page canvas.
    const backdrop = classes
      .map((name) => ruleFor(css, name))
      .find((rule) => rule?.selector.endsWith('::backdrop'));
    expect(backdrop?.body).toMatch(/background-color:\s*var\(--sl-canvas\)/);
    // The tagline stays at the top: focus on open lands above the rules, so the body is not scrolled down.
    const body = dialog.querySelector<HTMLElement>('[data-slot="dialog-body"]')!;
    const banner = body.querySelector('[data-slot="dialog-banner"]')!;
    expect(body.firstElementChild).toBe(banner);
    const list = body.querySelector('ul')!;
    expect(document.activeElement).not.toBeNull();
    expect(list.contains(document.activeElement)).toBe(false);
    expect(
      list.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_PRECEDING
    ).toBeTruthy();
  });
});
