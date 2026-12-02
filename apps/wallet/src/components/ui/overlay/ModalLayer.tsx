'use client';

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import {
  hideSiblings,
  isTopLayer,
  type Layer,
  lockScroll,
  pushLayer,
  restoreFocus,
  returnTargetOf,
  trapTab,
} from './layers';
import { usePresence, useOverlayRoot } from './presence';
import { OVERLAY } from './styles';

/** Fired on `document` when a modal layer opens: every open popover outside it closes. */
export const MODAL_OPEN_EVENT = 'pax-overlay-modal-open';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export interface ModalLayerProps {
  open: boolean;
  role: 'dialog' | 'alertdialog';
  /** Escape, scrim press and the close control end here. */
  onDismiss(reason: 'escape' | 'scrim'): void;
  /** Alert dialogs ignore scrim presses. */
  dismissOnScrim: boolean;
  labelledBy: string;
  describedBy?: string;
  /** Width class of the panel. */
  widthClass: string;
  /** The element that takes focus on open; the panel when it returns null. */
  initialFocus(panel: HTMLElement): HTMLElement | null;
  /** Receives focus when the panel has nothing to tab to. */
  fallbackFocus: RefObject<HTMLElement | null>;
  panelClassName?: string;
  children: ReactNode;
  'data-overlay'?: string;
}

/**
 * The modal layer under Dialog and AlertDialog: portal on `body`, scrim, centred panel that fits the window
 * (`calc(100dvh - 2rem)` at most), page inert and scroll-locked, Tab kept inside, Escape and scrim press for the
 * top layer only, focus back to the opener on close.
 */
export function ModalLayer(props: ModalLayerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const positioner = useRef<HTMLDivElement>(null);
  const { mounted, state } = usePresence(props.open, panel);
  const root = useOverlayRoot(mounted);
  const latest = useRef(props);
  const pendingFocus = useRef<(() => void) | null>(null);
  latest.current = props;
  const layerRef = useRef<Layer | null>(null);
  const pressOnTop = useRef(false);

  useIsoLayoutEffect(() => {
    if (!root) return;
    root.className = OVERLAY.dialogRoot;
  }, [root]);

  useIsoLayoutEffect(() => {
    const element = panel.current;
    if (!props.open || !root || !element) return;
    const opener = returnTargetOf(document.activeElement);
    document.dispatchEvent(new CustomEvent(MODAL_OPEN_EVENT, { detail: { root } }));
    const restoreSiblings = hideSiblings(root);
    const unlock = lockScroll(root);
    const layer: Layer = {
      kind: props.role,
      contains: (target) => element.contains(target),
      onEscape: () => latest.current.onDismiss('escape'),
      // Scrim presses are answered by the scrim's click, so that the press cannot reach the page.
      onOutsidePress: () => {},
      // Every control of the layer takes part, the panel's and those of layers portalled into its root.
      onTab: (event) => trapTab(event, root, latest.current.fallbackFocus.current ?? element),
    };
    layerRef.current = layer;
    const pop = pushLayer(layer);
    (latest.current.initialFocus(element) ?? element).focus({ preventScroll: true });
    return () => {
      pop();
      layerRef.current = null;
      unlock();
      restoreSiblings();
      const restore = () => {
        const active = document.activeElement;
        if (!active || active === document.body || root.contains(active)) restoreFocus(opener());
      };
      restore();
      // React puts focus back on the element it saw before the commit once the cleanup has run; the effect
      // below repeats the restore after that.
      pendingFocus.current = restore;
    };
  }, [props.open, root]);

  useIsoLayoutEffect(() => {
    const restore = pendingFocus.current;
    pendingFocus.current = null;
    restore?.();
  });

  // A leaving layer takes no input while its exit runs.
  useIsoLayoutEffect(() => {
    if (positioner.current) positioner.current.inert = !props.open;
  }, [props.open, mounted, root]);

  if (!mounted || !root) return null;
  return createPortal(
    <div
      className={OVERLAY.dialogPositioner}
      data-state={state}
      ref={positioner}
      data-overlay={props['data-overlay'] ?? props.role}
    >
      <div
        aria-hidden="true"
        data-overlay-scrim=""
        className={OVERLAY.scrim}
        onPointerDown={() => {
          pressOnTop.current = layerRef.current !== null && isTopLayer(layerRef.current);
        }}
        onClick={() => {
          const onTop = pressOnTop.current;
          pressOnTop.current = false;
          if (onTop && latest.current.dismissOnScrim) latest.current.onDismiss('scrim');
        }}
      />
      <div
        ref={panel}
        role={props.role}
        aria-modal="true"
        aria-labelledby={props.labelledBy}
        aria-describedby={props.describedBy}
        tabIndex={-1}
        data-overlay-panel=""
        className={cn(OVERLAY.dialogPanel, props.widthClass, props.panelClassName)}
      >
        {props.children}
      </div>
    </div>,
    root
  );
}
