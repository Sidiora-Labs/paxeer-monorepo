'use client';

import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import { type Layer, pushLayer, restoreFocus, setReturnTarget, tabbables } from './layers';
import { MODAL_OPEN_EVENT } from './ModalLayer';
import { place, type Placement } from './placement';
import { usePresence, useOverlayRoot } from './presence';
import { OVERLAY, POPOVER_GEOMETRY } from './styles';

export interface PopoverProps {
  open: boolean;
  onClose(): void;
  anchor: RefObject<HTMLElement | null>;
  width?: 320 | 'anchor';
  label: string;
  children: ReactNode;
  side?: 'bottom' | 'top';
  align?: 'start' | 'end';
}

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Non-modal panel anchored to `anchor`: 320 wide (never wider than 92% of the window) or as wide as the
 * anchor, below or above it, aligned to its start or end edge; it flips to the other side and shifts along the
 * edge to stay inside the window, and its content scrolls when the window is too short. Focus moves in on open
 * and back to the anchor on close; Escape, a press outside and Tab out of it close it. It is a `dialog` named by
 * `label`, unless its content is itself a `menu` or `listbox`, which then names itself.
 *
 * The caller keeps `aria-expanded` (and `aria-haspopup` where it fits) on its anchor.
 */
export function Popover({
  open,
  onClose,
  anchor,
  width = 320,
  label,
  children,
  side = 'bottom',
  align = 'start',
}: PopoverProps): JSX.Element | null {
  const panel = useRef<HTMLDivElement>(null);
  const { mounted, state } = usePresence(open, panel);
  const root = useOverlayRoot(mounted, () =>
    anchor.current?.closest<HTMLElement>('[data-overlay-root]') ?? null
  );
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [anchorWidth, setAnchorWidth] = useState<number | null>(null);
  const measuredPlacement = useRef<Placement | null>(null);
  const measuredAnchorWidth = useRef<number | null>(null);
  const [selfNamed, setSelfNamed] = useState(false);
  const id = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const closed = useRef(false);
  /** Calls onClose once per opening. */
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    closeRef.current();
  };
  const pressOnAnchor = useRef(false);
  const pendingFocus = useRef<(() => void) | null>(null);

  useIsoLayoutEffect(() => {
    if (!root) return;
    root.className = OVERLAY.popoverRoot;
    setReturnTarget(root, () => anchor.current);
  }, [root]);

  /* placement: on open, on window resize and scroll, and when the panel's content changes size */
  useIsoLayoutEffect(() => {
    const element = panel.current;
    if (!open || !root || !element) return;
    // The side chosen at opening is kept while open (until the window changes size), so that content that
    // grows, or larger text, never throws the panel across its anchor; it then scrolls inside instead.
    let kept: Placement['side'] | null = null;
    let last = '';
    const update = (resized = false) => {
      const target = anchor.current;
      const current = panel.current;
      if (!target || !current) return;
      if (resized) kept = null;
      const rect = target.getBoundingClientRect();
      const panelWidth = width === 'anchor' ? rect.width : current.offsetWidth;
      const natural = current.scrollHeight;
      const key = [rect.top, rect.left, rect.width, rect.height, panelWidth, natural, window.innerWidth, window.innerHeight].join();
      if (key === last && !resized) return;
      last = key;
      const rtl = getComputedStyle(target).direction === 'rtl';
      const next = place({
        anchor: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        panel: { width: panelWidth, height: natural },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        side: kept ?? side,
        align,
        offset: POPOVER_GEOMETRY.offset,
        margin: POPOVER_GEOMETRY.margin,
        rtl,
        keepSide: kept !== null,
      });
      kept = next.side;
      // Written at once, in the frame the anchor or the content moved, then kept in state for the render.
      current.style.translate = `${next.left}px ${next.top}px`;
      current.style.maxHeight = `${next.maxHeight}px`;
      if (width === 'anchor') {
        current.style.width = `${rect.width}px`;
        if (measuredAnchorWidth.current !== rect.width) {
          measuredAnchorWidth.current = rect.width;
          setAnchorWidth(rect.width);
        }
      }
      const previous = measuredPlacement.current;
      if (
        previous?.top !== next.top ||
        previous.left !== next.left ||
        previous.side !== next.side ||
        previous.maxHeight !== next.maxHeight
      ) {
        measuredPlacement.current = next;
        setPlacement(next);
      }
    };
    // The anchor may move without changing size (a header that reflows); it is followed frame by frame.
    let frame = 0;
    const follow = () => {
      update();
      frame = requestAnimationFrame(follow);
    };
    const onResize = () => update(true);
    const onScroll = () => update();
    const onChange = () => update();
    update();
    frame = requestAnimationFrame(follow);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onChange) : null;
    observer?.observe(element.firstElementChild ?? element);
    if (anchor.current) observer?.observe(anchor.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      observer?.disconnect();
    };
  }, [open, root, width, side, align]);

  /* a menu or listbox inside names itself */
  useIsoLayoutEffect(() => {
    const first = panel.current?.firstElementChild;
    const next = Boolean(first && /^(menu|listbox)$/.test(first.getAttribute('role') ?? ''));
    if (next !== selfNamed) setSelfNamed(next);
  });

  /* the layer: Escape, outside press, Tab out; focus in on open and back to the anchor on close */
  useIsoLayoutEffect(() => {
    const element = panel.current;
    if (!open || !root || !element) return;
    closed.current = false;
    const inside = (node: Node | null) => Boolean(node && root.contains(node));
    const layer: Layer = {
      kind: 'popover',
      contains: (target) => inside(target) || Boolean(anchor.current?.contains(target)),
      onEscape: () => {
        close();
        restoreFocus(anchor.current);
      },
      onOutsidePress: () => close(),
      onTab: (event) => {
        const active = document.activeElement;
        const controls = tabbables(element);
        if (!inside(active)) {
          // From the anchor, Tab enters the panel.
          if (active === anchor.current && !event.shiftKey && controls[0]) {
            event.preventDefault();
            controls[0].focus();
          }
          return;
        }
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && (active === first || active === element || !first)) {
          event.preventDefault();
          close();
          restoreFocus(anchor.current);
        } else if (!event.shiftKey && (active === last || !last)) {
          event.preventDefault();
          close();
          const scope =
            anchor.current?.closest<HTMLElement>('[data-overlay-panel]') ?? document.body;
          const order = tabbables(scope);
          const at = anchor.current ? order.indexOf(anchor.current) : -1;
          restoreFocus(at >= 0 && order[at + 1] ? order[at + 1] : anchor.current);
        }
      },
    };
    const pop = pushLayer(layer);
    const onModal = () => close();
    document.addEventListener(MODAL_OPEN_EVENT, onModal);
    const onPointer = (event: PointerEvent) => {
      pressOnAnchor.current =
        event.target instanceof Node && Boolean(anchor.current?.contains(event.target));
    };
    document.addEventListener('pointerdown', onPointer, true);
    (tabbables(element)[0] ?? element).focus({ preventScroll: true });
    return () => {
      pop();
      document.removeEventListener(MODAL_OPEN_EVENT, onModal);
      document.removeEventListener('pointerdown', onPointer, true);
      const restore = () => {
        const active = document.activeElement;
        if (!active || active === document.body || root.contains(active)) restoreFocus(anchor.current);
      };
      restore();
      // React refocuses the element it saw before the commit after this cleanup; repeated below.
      pendingFocus.current = restore;
    };
  }, [open, root]);

  useIsoLayoutEffect(() => {
    const restore = pendingFocus.current;
    pendingFocus.current = null;
    restore?.();
  });

  if (!mounted || !root) return null;
  const style: CSSProperties = {
    // Placed by `translate` from the window's corner: following a moving anchor is a visual move, not a
    // layout move of the page.
    top: 0,
    left: 0,
    translate: `${placement?.left ?? 0}px ${placement?.top ?? 0}px`,
    maxHeight: placement ? placement.maxHeight : undefined,
    width: width === 'anchor' && anchorWidth !== null ? anchorWidth : undefined,
    visibility: placement ? undefined : 'hidden',
  };
  return createPortal(
    <div
      ref={panel}
      id={id}
      role={selfNamed ? undefined : 'dialog'}
      aria-label={selfNamed ? undefined : label}
      tabIndex={-1}
      data-overlay="popover"
      data-state={open ? state : 'closed'}
      data-side={placement?.side ?? side}
      data-align={align}
      className={cn(OVERLAY.popoverPanel, width === 320 && OVERLAY.popoverWidth320)}
      style={style}
      onBlur={(event) => {
        // Focus that leaves for another element outside the panel closes it; a press on the anchor is left to
        // the anchor, which toggles.
        const next = event.relatedTarget as Node | null;
        if (!open || !next || root.contains(next)) return;
        if (pressOnAnchor.current && anchor.current?.contains(next)) return;
        close();
      }}
    >
      {children}
    </div>,
    root
  );
}
