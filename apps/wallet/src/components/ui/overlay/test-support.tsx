import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

export function mount(element: ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

export function rerender(element: ReactElement) {
  act(() => root!.render(element));
}

export function unmountAll() {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.removeAttribute('style');
}

export function key(name: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement ?? document.body;
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
  });
}

/**
 * Tab as a user presses it: keydown on the focused element; unless a handler cancels it, focus moves to the
 * next (or previous) element in sequential focus order, as the browser does.
 */
export function tab(init: { shiftKey?: boolean } = {}) {
  const target = document.activeElement ?? document.body;
  let cancelled = false;
  act(() => {
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    cancelled = event.defaultPrevented;
  });
  if (cancelled) return;
  const order = Array.from(
    document.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => !element.closest('[inert]'));
  const at = order.indexOf(document.activeElement as HTMLElement);
  const next = init.shiftKey ? (at <= 0 ? null : order[at - 1]) : order[at + 1];
  act(() => {
    if (next) next.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  });
}

/** A press as the browser delivers it: pointerdown, then click. */
export function press(target: Element) {
  const Pointer = (window as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  act(() => {
    target.dispatchEvent(new Pointer('pointerdown', { bubbles: true, cancelable: true }));
  });
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

export function focus(element: Element | null) {
  act(() => (element as HTMLElement | null)?.focus());
}

export function byText(text: string, root: ParentNode = document): HTMLElement {
  for (const selector of ['button', 'h2', '[role]']) {
    const found = Array.from(root.querySelectorAll<HTMLElement>(selector)).find(
      (element) => element.textContent?.trim() === text
    );
    if (found) return found;
  }
  throw new Error(`no element with text ${text}`);
}
