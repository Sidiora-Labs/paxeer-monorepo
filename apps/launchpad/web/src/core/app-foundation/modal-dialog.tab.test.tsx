// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { ModalDialog } from './modal-dialog';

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

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
function mount(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
}
function unmountAll() {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  document.body.innerHTML = '';
}
afterEach(unmountAll);

const dialogOf = () => document.querySelector<HTMLElement>('dialog')!;
const tab = (shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
  return event;
};

/** A page control behind the dialog, so a Tab that escapes the dialog has somewhere to go. */
function pageBehind() {
  const page = document.createElement('button');
  page.textContent = 'Page control';
  document.body.appendChild(page);
  page.focus();
  return page;
}

function Several() {
  return (
    <ModalDialog open onClose={() => {}} aria-labelledby="several-title">
      <h2 id="several-title" tabIndex={-1} data-autofocus>
        Choose
      </h2>
      <button type="button">First</button>
      <input aria-label="Amount" />
      <button type="button" disabled>
        Disabled
      </button>
      <button type="button">Last</button>
    </ModalDialog>
  );
}

function OneControl() {
  return (
    <ModalDialog open onClose={() => {}} aria-labelledby="one-title">
      <h2 id="one-title" tabIndex={-1} data-autofocus>
        Sign in
      </h2>
      <p>Nothing to choose yet.</p>
      <button type="button">Close sign-in</button>
    </ModalDialog>
  );
}

const button = (name: string) =>
  Array.from(dialogOf().querySelectorAll('button')).find((item) => item.textContent === name)!;

function assertSeveralCycle({ fromTitle }: { fromTitle: boolean }) {
  const title = dialogOf().querySelector('h2')!;
  expect(document.activeElement).toBe(title);
  if (fromTitle) {
    // Backwards from the title wraps to the last control.
    expect(tab(true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button('Last'));
  }
  // Forwards from the last control wraps to the first.
  act(() => button('Last').focus());
  expect(tab().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(button('First'));
  // Backwards from the first control wraps to the last.
  expect(tab(true).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(button('Last'));
  // Between controls the engine moves focus itself.
  act(() => button('First').focus());
  expect(tab().defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(button('First'));
}

function assertOneControl({ fromTitle }: { fromTitle: boolean }) {
  const close = button('Close sign-in');
  if (fromTitle) {
    expect(tab(true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  }
  act(() => close.focus());
  for (const shift of [false, true, false]) {
    expect(tab(shift).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  }
}

describe('ModalDialog keeps Tab inside', () => {
  it('nativeDialogKeepsTabInside (several controls, forwards and backwards)', () => {
    const restore = emulateNativeDialog();
    const page = pageBehind();
    try {
      mount(<Several />);
      assertSeveralCycle({ fromTitle: true });
    } finally {
      unmountAll();
      restore();
      page.remove();
    }
  });

  it('nativeDialogKeepsTabInside (one control: the close button keeps focus)', () => {
    const restore = emulateNativeDialog();
    const page = pageBehind();
    try {
      mount(<OneControl />);
      assertOneControl({ fromTitle: true });
    } finally {
      unmountAll();
      restore();
      page.remove();
    }
  });

  it('nativeDialogKeepsTabInside (the first Tab from the title moves on to the first control)', () => {
    const restore = emulateNativeDialog();
    try {
      mount(<Several />);
      const title = dialogOf().querySelector('h2')!;
      expect(document.activeElement).toBe(title);
      // The title precedes every control, so the engine's own next step is the first control.
      expect(tab().defaultPrevented).toBe(false);
    } finally {
      unmountAll();
      restore();
    }
  });

  it('nativeDialogKeepsTabInside (a caller that handles Tab itself keeps it)', () => {
    const restore = emulateNativeDialog();
    let seen = 0;
    try {
      mount(
        <ModalDialog
          open
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return;
            seen += 1;
            event.preventDefault();
          }}
          aria-label="Own handling"
        >
          <button type="button">First</button>
          <button type="button">Last</button>
        </ModalDialog>
      );
      act(() => button('Last').focus());
      expect(tab().defaultPrevented).toBe(true);
      expect(seen).toBe(1);
      // The caller prevented the default and moved nothing: focus stays where it was.
      expect(document.activeElement).toBe(button('Last'));
    } finally {
      unmountAll();
      restore();
    }
  });

  it('containedDialogStillTrapsTab (several controls, forwards and backwards)', () => {
    const page = pageBehind();
    mount(<Several />);
    // The page behind is inert while the contained dialog is open.
    expect(page.closest('[inert]')).not.toBeNull();
    assertSeveralCycle({ fromTitle: false });
  });

  it('containedDialogStillTrapsTab (one control: the close button keeps focus)', () => {
    const page = pageBehind();
    mount(<OneControl />);
    expect(page.closest('[inert]')).not.toBeNull();
    assertOneControl({ fromTitle: false });
  });
});
