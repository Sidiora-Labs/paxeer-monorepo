// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { ModalFrame } from './overlays';
import { Sheet } from './sheet';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

type Frame = typeof ModalFrame;
const frames: Array<[string, Frame]> = [
  ['ModalFrame', ModalFrame],
  ['Sheet', Sheet],
];

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
function mount(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return { root, container };
}
function unmountAll() {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
}
afterEach(unmountAll);

const dialogOf = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const titleOf = (dialog: HTMLElement) =>
  document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')!;
const tab = (shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
};
/** Elements in sequential focus order (all tabindex values here are 0 or -1). */
const tabbable = (scope: ParentNode) =>
  Array.from(
    scope.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')
  ).filter((element) => element.tabIndex >= 0 && !element.matches(':disabled'));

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

function openWithOpener(Frame: Frame, body: React.ReactNode, onClose: () => void) {
  const opener = document.createElement('button');
  opener.textContent = 'Open';
  document.body.appendChild(opener);
  opener.focus();
  const view = mount(
    <Frame open onClose={onClose} title="Sign in" subtitle="Use your wallet" closeLabel="Close sign-in">
      {body}
    </Frame>
  );
  const close = () =>
    act(() =>
      view.root.render(
        <Frame open={false} onClose={onClose} title="Sign in">
          {body}
        </Frame>
      )
    );
  return { opener, close };
}

describe('dialog opening focus', () => {
  for (const [engine, setup] of engines) {
    for (const [name, Frame] of frames) {
      it(`modalOpensWithFocusOnItsTitle (${name}, ${engine})`, () => {
        const restore = setup();
        let closes = 0;
        const onClose = () => {
          closes += 1;
        };
        const body = (
          <>
            <button type="button">First control</button>
            <input aria-label="Amount" />
          </>
        );
        const { opener, close } = openWithOpener(Frame, body, onClose);
        try {
          const dialog = dialogOf();
          const title = titleOf(dialog);
          // Focus starts on the title, not on the close button.
          expect(title.tagName).toBe('H2');
          expect(document.activeElement).toBe(title);
          // Focusable by script only: it is not a Tab stop.
          expect(title.tabIndex).toBe(-1);
          expect(tabbable(dialog)).not.toContain(title);
          // The dialog keeps its accessible name.
          expect(title.textContent).toBe('Sign in');
          // The first Tab from the title is not trapped: it moves on to the next control in
          // sequence, which is the first control inside the dialog.
          expect(tab().defaultPrevented).toBe(false);
          const order = tabbable(document.body);
          const next = order.find(
            (element) => title.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
          );
          expect(next).toBe(tabbable(dialog)[0]);
          expect(dialog.contains(next!)).toBe(true);
          // Escape still closes and focus returns to the opener.
          act(() => {
            dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          });
          if (engine === 'native modal dialog') {
            // The native engine reports Escape through the cancel event.
            act(() => {
              dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
            });
          }
          expect(closes).toBe(1);
          // The close button still closes.
          const closeButton = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close sign-in"]')!;
          act(() => closeButton.click());
          expect(closes).toBe(2);
          close();
          expect(document.querySelector('[role="dialog"]')).toBeNull();
          expect(document.activeElement).toBe(opener);
        } finally {
          unmountAll();
          opener.remove();
          restore();
        }
      });

      it(`modalKeepsACallersOpeningFocus (${name}, ${engine})`, () => {
        const restore = setup();
        const body = (
          <>
            <button type="button">Filter</button>
            <input aria-label="Search" data-autofocus />
          </>
        );
        const { opener, close } = openWithOpener(Frame, body, () => {});
        try {
          const dialog = dialogOf();
          const field = dialog.querySelector<HTMLInputElement>('input[aria-label="Search"]')!;
          expect(document.activeElement).toBe(field);
          // The title does not compete with the caller's choice.
          expect(titleOf(dialog).hasAttribute('data-autofocus')).toBe(false);
          expect(titleOf(dialog).hasAttribute('autofocus')).toBe(false);
          close();
          expect(document.activeElement).toBe(opener);
        } finally {
          unmountAll();
          opener.remove();
          restore();
        }
      });

      it(`sheetHandleIsAboveTheTitle (${name}, ${engine})`, () => {
        const restore = setup();
        const { opener } = openWithOpener(Frame, <p>Content</p>, () => {});
        try {
          const dialog = dialogOf();
          const title = titleOf(dialog);
          const content = Array.from(dialog.querySelectorAll('p')).find((p) => p.textContent === 'Content')!;
          const handle = dialog.querySelector<HTMLElement>('.rounded-pill.h-1.w-8');
          if (name === 'ModalFrame') {
            // A plain dialog has no handle.
            expect(handle).toBeNull();
            return;
          }
          expect(handle).not.toBeNull();
          expect(handle!.getAttribute('aria-hidden')).toBe('true');
          // The handle is the first thing in the sheet: its top edge, above the header.
          expect(dialog.firstElementChild).toBe(handle);
          expect(handle!.contains(title)).toBe(false);
          // Vertical order: handle, then title (and subtitle), then content.
          expect(handle!.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
          expect(title.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
          const subtitle = document.getElementById(dialog.getAttribute('aria-describedby') ?? '')!;
          expect(handle!.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
          // Nothing but the content sits between the subtitle and the content.
          const body = content.parentElement!;
          expect(body.contains(handle)).toBe(false);
          expect(body.firstElementChild).toBe(content);
        } finally {
          unmountAll();
          opener.remove();
          restore();
        }
      });
    }
  }

  it('modalTitleDrawsNoOpeningRing', async () => {
    const globals = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    // The page draws an unlayered ring on :focus-visible, which a plain layered utility cannot undo.
    expect(globals).toMatch(/(?:^|\n):focus-visible\s*\{[^}]*outline:/);
    for (const [, setup] of engines) {
      for (const [, Frame] of frames) {
        const restore = setup();
        const { opener } = openWithOpener(Frame, <button type="button">First control</button>, () => {});
        try {
          const dialog = dialogOf();
          const title = titleOf(dialog);
          expect(document.activeElement).toBe(title);
          const classes = title.className.split(/\s+/).filter(Boolean);
          const css = await compiledCss(classes);
          const rules = classes.map((name) => ruleFor(css, name)).filter((rule) => rule !== null);
          // An unconditional, important declaration on the focused title itself.
          const unconditional = rules
            .filter((rule) => !rule.selector.includes(':'))
            .map((rule) => rule.body)
            .join(';');
          expect(unconditional).toMatch(/(?:^|;|\s)outline(?:-style)?:\s*none\s*!important/);
          const all = rules.map((rule) => rule.body).join(';');
          expect(all).not.toMatch(/box-shadow:|--tw-ring|--tw-shadow/);
          // Keyboard focus on the controls keeps the page's ring.
          for (const control of tabbable(dialog)) {
            const own = control.className.split(/\s+/).filter(Boolean);
            const controlCss = await compiledCss(own);
            const body = own.map((name) => ruleFor(controlCss, name)?.body ?? '').join(';');
            expect(body).not.toMatch(/outline(?:-style)?:\s*none/);
          }
        } finally {
          unmountAll();
          opener.remove();
          restore();
        }
      }
    }
  });
});
