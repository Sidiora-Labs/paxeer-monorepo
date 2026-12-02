'use client';

/**
 * The full-window flow of the desktop interface (R42): a flow that takes the whole window
 * (create, restore, import from "Add or connect wallet") is drawn here, never by a view's own
 * fixed layer. Through a portal on the body: the brand-only header, a Close control and the
 * content centred in a column of `width` (480 default) with the page's top spacing. The layer is
 * its own scroll container. While it is open the frame under it (the desktop root's skip link,
 * header, page bar, main, footer) is `hidden` and `inert`, so the document is only as long as the layer;
 * on close the frame and the window's scroll position come back. It traps Tab, closes on Escape
 * through `onClose` (the flow may refuse while dirty), holds `window-layer` and takes no scroll
 * lock. Its layer sits below the dialog layer, so a dialog or alert dialog opened from inside it
 * shows above it, and toasts stay above both. One layer at a time: a second one is refused
 * (renders nothing) while another is open.
 *
 * On the phone interface it renders its children in place (no layer), so a caller can use it
 * unconditionally.
 */
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { useInterface } from '@/theme/interface';
import { ShellCoreContext } from './context';
import { useDesktopCopy } from './desktop/copy';
import { DESKTOP_VAR } from './desktop/presentation';
import { TEXT_BUTTON } from './desktop/styles';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** The frame parts a window layer hides: the children of the desktop shell root that make the page
 * (skip link, header, page bar slot, main, footer); the overlay host, toasts and palette stay. */
export const WINDOW_FRAME_SELECTOR = [
  '[data-skip-link]',
  '[data-desktop-header]',
  '[data-page-bar-slot]',
  '[data-shell-main]',
  '[data-desktop-footer]',
]
  .map((part) => `[data-shell-desktop] > ${part}`)
  .join(', ');

/** The layer of the window layer: above the page, below dialogs (opened from inside it) and toasts. */
const Z_WINDOW = 'var(--z-popover)';

/** The hold a window layer keeps while it is open. */
export const WINDOW_LAYER_HOLD = 'window-layer';

// One layer at a time: the open layer's token.
let owner: symbol | null = null;
const listeners = new Set<() => void>();
function setOwner(next: symbol | null) {
  owner = next;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
const readOwner = () => owner;

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) => el.closest('[hidden], [inert], [aria-hidden="true"]') === null
  );
}

export interface WindowLayerProps {
  open: boolean;
  onClose(): void;
  /** The layer's accessible name. */
  label: string;
  /** The column width (a form token); 480 by default. */
  width?: 420 | 480 | 512;
  children: ReactNode;
}

export function WindowLayer(p: WindowLayerProps): JSX.Element | null {
  const core = useContext(ShellCoreContext);
  const rootInterface = useInterface();
  const desktop = (core?.interface ?? rootInterface) === 'desktop';
  if (!desktop) return p.open ? <>{p.children}</> : null;
  return <DesktopWindowLayer {...p} />;
}

function DesktopWindowLayer(p: WindowLayerProps): JSX.Element | null {
  const core = useContext(ShellCoreContext);
  const copy = useDesktopCopy();
  const token = useRef<symbol>(Symbol('window-layer'));
  const current = useSyncExternalStore(subscribe, readOwner, () => null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(p.onClose);
  onCloseRef.current = p.onClose;

  // Claim the one layer; a second open layer is refused while another holds it (it takes the
  // layer only once the first one has closed).
  useIsoLayoutEffect(() => {
    if (!p.open) return;
    const me = token.current;
    const claim = () => {
      if (owner === null) setOwner(me);
    };
    claim();
    const stop = subscribe(claim);
    return () => {
      stop();
      if (owner === me) setOwner(null);
    };
  }, [p.open]);
  const active = p.open && current === token.current;

  // The frame under the layer: hidden and inert while open; frame, scroll and focus restored on close.
  useIsoLayoutEffect(() => {
    if (!active) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scrollY = window.scrollY;
    const parts = Array.from(document.querySelectorAll<HTMLElement>(WINDOW_FRAME_SELECTOR)).map(
      (el) => ({
        el,
        hidden: el.hidden,
        inert: el.hasAttribute('inert'),
      })
    );
    for (const { el } of parts) {
      el.hidden = true;
      el.setAttribute('inert', '');
    }
    const brand = layerRef.current?.querySelector<HTMLAnchorElement>('[data-brand]');
    if (brand) {
      brand.removeAttribute('href');
      brand.setAttribute('role', 'button');
      brand.tabIndex = 0;
    }
    layerRef.current?.focus({ preventScroll: true });
    return () => {
      for (const { el, hidden, inert } of parts) {
        el.hidden = hidden;
        if (!inert) el.removeAttribute('inert');
      }
      window.scrollTo({ top: scrollY });
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('[data-shell-main]')?.focus({ preventScroll: true });
    };
  }, [active]);

  // A hold while open. The core's identity changes with its holds, so it is read through a ref:
  // depending on it would release and take the hold again without end.
  const coreRef = useRef(core);
  coreRef.current = core;
  useEffect(() => {
    if (!active) return;
    return coreRef.current?.hold(WINDOW_LAYER_HOLD);
  }, [active]);

  // Escape closes (a dialog opened from inside handles its own Escape first); Tab stays inside.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const layer = layerRef.current;
      if (!layer || event.defaultPrevented) return;
      const target = event.target instanceof Node ? event.target : null;
      const inside = target === null || target === document.body || layer.contains(target);
      if (!inside) return;
      if (
        (event.key === 'Enter' || event.key === ' ') &&
        target instanceof Element &&
        target.closest('[data-brand]')
      ) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = tabbables(layer);
      if (items.length === 0) {
        event.preventDefault();
        layer.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (event.shiftKey && (at === first || at === layer || !layer.contains(at))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (at === last || !layer.contains(at))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);

  if (!active || typeof document === 'undefined') return null;
  const width = p.width ?? 480;
  return createPortal(
    <div
      ref={layerRef}
      role="dialog"
      aria-modal="true"
      aria-label={p.label}
      tabIndex={-1}
      data-window-layer=""
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-brand]')) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
      }}
      data-ui=""
      className="fixed inset-0 overflow-y-auto overscroll-contain bg-pax-page text-pax-primary outline-none"
      style={{ zIndex: Z_WINDOW }}
    >
      <DesktopHeader variant="brand-only" />
      <div
        className="mx-auto w-full min-w-0 px-gutter-desktop pb-12 pt-8 lg:pt-form-top"
        style={{ maxWidth: `calc(${DESKTOP_VAR.form[width]} + 2 * ${DESKTOP_VAR.gutter})` }}
      >
        <button
          type="button"
          data-window-close=""
          onClick={() => onCloseRef.current()}
          className={`-ms-2 mb-4 ${TEXT_BUTTON}`}
        >
          <X aria-hidden="true" className="size-icon-18 shrink-0" />
          <span>{copy.common.close}</span>
        </button>
        <div data-window-content="" className="w-full min-w-0">
          {p.children}
        </div>
      </div>
    </div>,
    document.body
  );
}
