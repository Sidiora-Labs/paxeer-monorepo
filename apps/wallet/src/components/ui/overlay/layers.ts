/**
 * Shared machinery of the overlay kit: one stack of open layers (popovers, dialogs, alert dialogs), so that
 * Escape, an outside press and Tab are answered by the top layer only; the page scroll lock; the inert page
 * behind a modal layer; and the focus helpers.
 */

export type LayerKind = 'popover' | 'dialog' | 'alertdialog';

export interface Layer {
  kind: LayerKind;
  /** Elements that count as "inside" the layer for an outside press (panel, and a popover's anchor). */
  contains(target: Node): boolean;
  /** Escape. */
  onEscape(event: KeyboardEvent): void;
  /** A press outside every element of the layer. */
  onOutsidePress(event: PointerEvent): void;
  /** Tab while focus is inside the layer (or, for a modal layer, anywhere). */
  onTab(event: KeyboardEvent): void;
}

const stack: Layer[] = [];
let listening = false;

function topLayer(): Layer | undefined {
  return stack[stack.length - 1];
}

function keydown(event: KeyboardEvent) {
  const top = topLayer();
  if (!top) return;
  if (event.key === 'Escape') {
    if (event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    top.onEscape(event);
  } else if (event.key === 'Tab') {
    top.onTab(event);
  }
}

function pointerdown(event: PointerEvent) {
  const top = topLayer();
  if (!top || !(event.target instanceof Node)) return;
  if (top.contains(event.target)) return;
  top.onOutsidePress(event);
}

function listen(on: boolean) {
  if (on === listening || typeof document === 'undefined') return;
  listening = on;
  if (on) {
    document.addEventListener('keydown', keydown);
    document.addEventListener('pointerdown', pointerdown, true);
  } else {
    document.removeEventListener('keydown', keydown);
    document.removeEventListener('pointerdown', pointerdown, true);
  }
}

/** Puts a layer on top of the stack; the returned function takes it off (from any position). */
export function pushLayer(layer: Layer): () => void {
  stack.push(layer);
  listen(true);
  return () => {
    const index = stack.indexOf(layer);
    if (index >= 0) stack.splice(index, 1);
    if (stack.length === 0) listen(false);
  };
}

export function isTopLayer(layer: Layer): boolean {
  return topLayer() === layer;
}

/** Number of open layers (for cases). */
export function openLayerCount(): number {
  return stack.length;
}

/* ------------------------------------------------------------------ page scroll lock */

const regions: (HTMLElement | null)[] = [];
let releaseListeners: (() => void) | null = null;

const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function scrolls(style: string): boolean {
  return style === 'auto' || style === 'scroll' || style === 'overlay';
}

/**
 * Whether an element between `target` and `region` (both included) can still scroll by (dx, dy). Without a
 * region, any element outside the inert page counts, the page's own scroller excepted.
 */
function canScrollWithin(target: EventTarget | null, region: HTMLElement | null, dx: number, dy: number): boolean {
  let element: Element | null = target instanceof Element ? target : null;
  if (!element) return false;
  if (region ? !region.contains(element) : element.closest('[inert]')) return false;
  for (; element && element !== document.body && element !== document.documentElement; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (dy !== 0 && scrolls(style.overflowY) && element.scrollHeight > element.clientHeight) {
      if (dy > 0 ? element.scrollTop + element.clientHeight < element.scrollHeight - 1 : element.scrollTop > 0) return true;
    }
    if (dx !== 0 && scrolls(style.overflowX) && element.scrollWidth > element.clientWidth) {
      const left = Math.abs(element.scrollLeft);
      if (dx > 0 ? left + element.clientWidth < element.scrollWidth - 1 : left > 0) return true;
    }
    if (element === region) break;
  }
  return false;
}

function typesText(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

function keyDelta(event: KeyboardEvent): [number, number] {
  switch (event.key) {
    case 'ArrowLeft':
      return [-1, 0];
    case 'ArrowRight':
      return [1, 0];
    case 'ArrowUp':
    case 'PageUp':
    case 'Home':
      return [0, -1];
    case ' ':
      return [0, event.shiftKey ? -1 : 1];
    default:
      return [0, 1];
  }
}

function listenForScroll(): () => void {
  const top = () => regions[regions.length - 1] ?? null;
  const at = { x: window.scrollX, y: window.scrollY };
  let touch: { x: number; y: number } | null = null;
  const onWheel = (event: WheelEvent) => {
    if (!canScrollWithin(event.target, top(), event.deltaX, event.deltaY)) event.preventDefault();
  };
  const onTouchStart = (event: TouchEvent) => {
    const point = event.touches[0];
    touch = point ? { x: point.clientX, y: point.clientY } : null;
  };
  const onTouchMove = (event: TouchEvent) => {
    const point = event.touches[0];
    if (!point || !touch || event.touches.length > 1) return;
    const dx = touch.x - point.clientX;
    const dy = touch.y - point.clientY;
    touch = { x: point.clientX, y: point.clientY };
    if (!canScrollWithin(event.target, top(), dx, dy)) event.preventDefault();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !SCROLL_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (typesText(target)) return;
    // Space on a button or link activates it; it does not scroll.
    if (event.key === ' ' && target instanceof Element && target.closest('button, a[href], [role="button"]')) return;
    const [dx, dy] = keyDelta(event);
    if (!canScrollWithin(target, top(), dx, dy)) event.preventDefault();
  };
  // Scrolls no event above can stop (a dragged scrollbar, a find-in-page jump) are put back.
  const onScroll = () => {
    if (window.scrollX !== at.x || window.scrollY !== at.y) window.scrollTo(at.x, at.y);
  };
  const active = { passive: false, capture: true } as const;
  document.addEventListener('wheel', onWheel, active);
  document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  document.addEventListener('touchmove', onTouchMove, active);
  document.addEventListener('keydown', onKey);
  window.addEventListener('scroll', onScroll);
  return () => {
    document.removeEventListener('wheel', onWheel, active);
    document.removeEventListener('touchstart', onTouchStart, { capture: true });
    document.removeEventListener('touchmove', onTouchMove, active);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('scroll', onScroll);
  };
}

/**
 * Locks the page scroll under a modal layer while `region` (the layer; when left out, whatever is not inert)
 * keeps scrolling. It sets no style on the
 * page: wheel, touch and scroll keys that would move the page are cancelled instead, so the page keeps its
 * overflow and scrollbar (nothing is cut and nothing moves).
 */
export function lockScroll(region: HTMLElement | null = null): () => void {
  if (typeof document === 'undefined') return () => {};
  regions.push(region);
  if (regions.length === 1) {
    releaseListeners = listenForScroll();
    document.documentElement.setAttribute('data-scroll-locked', '');
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const index = regions.lastIndexOf(region);
    if (index >= 0) regions.splice(index, 1);
    if (regions.length === 0) {
      releaseListeners?.();
      releaseListeners = null;
      document.documentElement.removeAttribute('data-scroll-locked');
    }
  };
}

/* ------------------------------------------------------------------ the page behind a modal layer */

/**
 * Makes every child of `body` other than `keep` inert and hidden from assistive technology; the returned
 * function restores each element's earlier state. Nested modal layers restore in reverse order.
 */
export function hideSiblings(keep: HTMLElement): () => void {
  const parent = keep.parentElement;
  if (!parent) return () => {};
  const changed: Array<{ element: HTMLElement; inert: boolean; hidden: string | null }> = [];
  for (const child of Array.from(parent.children)) {
    if (child === keep || !(child instanceof HTMLElement)) continue;
    if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue;
    if (child.hasAttribute('data-overlay-keep')) continue;
    changed.push({ element: child, inert: child.inert, hidden: child.getAttribute('aria-hidden') });
    child.inert = true;
    child.setAttribute('aria-hidden', 'true');
  }
  return () => {
    for (const { element, inert, hidden } of changed.reverse()) {
      element.inert = inert;
      if (hidden === null) element.removeAttribute('aria-hidden');
      else element.setAttribute('aria-hidden', hidden);
    }
  };
}

/* ------------------------------------------------------------------ focus */

const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/** Elements of `container` reachable by Tab, in document order. */
export function tabbables(container: ParentNode): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => !element.closest('[inert]') && element.getAttribute('aria-hidden') !== 'true'
  );
}

/** First text-entry field of `container` (inputs, selects, text areas), if any. */
export function firstField(container: ParentNode): HTMLElement | null {
  return (
    tabbables(container).find((element) =>
      element.matches('input, select, textarea, [contenteditable="true"]')
    ) ?? null
  );
}

/** Keeps Tab and Shift+Tab inside `container`. */
export function trapTab(event: KeyboardEvent, container: HTMLElement, fallback: HTMLElement) {
  const controls = tabbables(container);
  const active = document.activeElement;
  if (controls.length === 0) {
    event.preventDefault();
    fallback.focus();
    return;
  }
  const first = controls[0];
  const last = controls[controls.length - 1];
  const inside = active instanceof Node && container.contains(active);
  if (!inside) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && (active === first || active === container || active === fallback)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

const returnTargets = new WeakMap<Element, () => HTMLElement | null>();

/** A popover registers its anchor on its root: an overlay opened from inside it returns focus there. */
export function setReturnTarget(root: Element, target: () => HTMLElement | null) {
  returnTargets.set(root, target);
}

/**
 * Where focus goes back to when an overlay opened from `opener` closes: the opener while it is in the
 * document, else the anchor of the popover that held it.
 */
export function returnTargetOf(opener: Element | null): () => Element | null {
  const holder = opener?.closest('[data-overlay-root]');
  const fallback = holder ? returnTargets.get(holder) : undefined;
  return () => (opener?.isConnected ? opener : (fallback?.() ?? null));
}

/** Focuses `element` if it is still in the document. */
export function restoreFocus(element: Element | null) {
  if (element instanceof HTMLElement && element.isConnected) element.focus({ preventScroll: true });
}

/* ------------------------------------------------------------------ motion */

/** True under the system's reduced-motion request or the wallet's own reduced-motion setting. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (document.documentElement.getAttribute('data-motion') === 'reduced') return true;
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/** Longest transition duration (ms) of an element as computed, for the exit timer. */
export function exitDuration(element: Element | null): number {
  if (!element || prefersReducedMotion()) return 0;
  const style = getComputedStyle(element);
  const parse = (value: string) =>
    value
      .split(',')
      .map((part) => part.trim())
      .map((part) => (part.endsWith('ms') ? parseFloat(part) : parseFloat(part) * 1000))
      .filter((n) => Number.isFinite(n));
  const durations = parse(style.transitionDuration || '0s');
  const delays = parse(style.transitionDelay || '0s');
  let longest = 0;
  durations.forEach((duration, i) => {
    longest = Math.max(longest, duration + (delays[i] ?? delays[0] ?? 0));
  });
  return longest;
}
