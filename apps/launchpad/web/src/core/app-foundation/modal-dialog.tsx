'use client';

import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from './use-dialog-focus';

interface ModalDialogProps extends Omit<ComponentPropsWithoutRef<'dialog'>, 'open' | 'onClose'> {
  open: boolean;
  onClose?: () => void;
  closeOnScrim?: boolean;
  /** Keep the native dialog in server markup for pre-hydration opening. */
  inline?: boolean;
}

const TABBABLE = 'button, a[href], input, select, textarea, [tabindex]';

/** Controls Tab can reach inside the dialog, in document order. */
function tabStops(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>(TABBABLE)).filter((item) => {
    if (item.tabIndex < 0 || item.matches(':disabled')) return false;
    if (item.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    for (let node: HTMLElement | null = item; node && node !== dialog; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

/**
 * Tab and Shift+Tab wrap inside the dialog. A native modal leaves the page behind
 * inert but still lets Tab from the last control leave the dialog for the
 * document body; the contained path traps it in useDialogFocus, and this
 * covers what that leaves (Shift+Tab from a script-only focus target such as the
 * title). Between controls the engine moves focus itself.
 */
function keepTabInside(event: React.KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const dialog = event.currentTarget;
  const items = tabStops(dialog);
  const active = document.activeElement;
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const inSequence = items.some((item) => item === active);
  const follows = (item: HTMLElement) =>
    !!active && !!(active.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
  const precedes = (item: HTMLElement) =>
    !!active && !!(active.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING);
  const wrap = event.shiftKey
    ? active === first || (!inSequence && !items.some(precedes))
    : active === last || (!inSequence && !items.some(follows));
  if (!wrap) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

/** A modal in the browser's top layer, with focus containment for older engines. */
export function ModalDialog({
  open,
  onClose,
  closeOnScrim = true,
  inline = false,
  children,
  className,
  ...props
}: ModalDialogProps) {
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const scrimStart = useRef(false);
  const native =
    typeof HTMLDialogElement !== 'undefined' &&
    typeof HTMLDialogElement.prototype.showModal === 'function';
  useEffect(() => {
    setMounted(true);
  }, []);
  useDialogFocus(ref, mounted && open && !native);

  useEffect(() => {
    const dialog = ref.current;
    if (!mounted || !open || !dialog) return;
    const opener = document.activeElement;
    const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
    const hadAutofocus = preferred?.hasAttribute('autofocus');
    preferred?.setAttribute('autofocus', '');
    if (native) {
      if (!dialog.open) dialog.showModal();
    }
    else {
      dialog.setAttribute('open', '');
      preferred?.focus();
    }
    if (!hadAutofocus) preferred?.removeAttribute('autofocus');
    return () => {
      if (native) {
        if (dialog.open) dialog.close();
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      }
    };
  }, [mounted, open, native]);

  if (!inline && (!mounted || !open)) return null;
  const outside = (
    event: React.PointerEvent<HTMLDialogElement> | React.MouseEvent<HTMLDialogElement>
  ) => {
    if (event.target !== event.currentTarget) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    );
  };
  const content = (
    <>
      {mounted && !native ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[var(--sl-z-modal)] bg-[var(--sl-tint-scrim)]"
          onClick={() => {
            if (closeOnScrim) closeRef.current?.();
          }}
        />
      ) : null}
      <dialog
        {...props}
        ref={ref}
        suppressHydrationWarning={inline}
        open={mounted && !native ? true : undefined}
        role="dialog"
        aria-modal="true"
        className={`sl-native-dialog ${className ?? ''}`}
        onCancel={(event) => {
          event.preventDefault();
          closeRef.current?.();
        }}
        onKeyDown={(event) => {
          props.onKeyDown?.(event);
          keepTabInside(event);
          if (!native && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeRef.current?.();
          }
        }}
        onPointerDown={(event) => {
          scrimStart.current = outside(event);
        }}
        onClick={(event) => {
          if (closeOnScrim && scrimStart.current && outside(event)) closeRef.current?.();
          scrimStart.current = false;
        }}
      >
        {children}
      </dialog>
    </>
  );
  return inline && (!mounted || native) ? content : createPortal(content, document.body);
}
