'use client';

/**
 * A page-wide bar under the header (offline, a network warning, a lost session). A view mounts
 * `<PageBar>` where it knows the condition; the desktop frame draws it in its slot under the
 * header, full width. When several are mounted the newest shows. Outside the desktop frame
 * (no slot) it draws in place.
 */
import { useCallback, useEffect, useId, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DESKTOP_VAR } from './presentation';
import { TEXT_BUTTON } from './styles';

const order: string[] = [];
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const newest = () => (order.length ? order[order.length - 1] : null);
const currentSlot = () => slot;
const none = () => null;

/** The frame's slot under the header. */
export function PageBarSlot(): JSX.Element {
  const ref = useCallback((element: HTMLDivElement | null) => {
    slot = element;
    emit();
  }, []);
  return <div ref={ref} data-page-bar-slot="" />;
}

export function PageBar(p: {
  tone: 'warning' | 'destructive';
  children: ReactNode;
  action?: { label: string; onPress(): void };
}): JSX.Element {
  const id = useId();
  useEffect(() => {
    order.push(id);
    emit();
    return () => {
      const index = order.indexOf(id);
      if (index >= 0) order.splice(index, 1);
      emit();
    };
  }, [id]);
  const shown = useSyncExternalStore(subscribe, newest, none);
  const target = useSyncExternalStore(subscribe, currentSlot, none);
  if (shown !== id) return <></>;
  const bar = (
    <div
      data-page-bar={p.tone}
      role={p.tone === 'destructive' ? 'alert' : 'status'}
      className={`w-full min-w-0 text-subhead text-pax-primary ${
        p.tone === 'destructive' ? 'bg-pax-danger-container' : 'bg-pax-warning-container'
      }`}
    >
      <div
        className="mx-auto flex min-h-hit w-full min-w-0 flex-wrap items-center justify-center gap-x-3 px-gutter-desktop"
        style={{ maxWidth: DESKTOP_VAR.gridMax }}
      >
        <p className="min-w-0 break-words py-2">{p.children}</p>
        {p.action ? (
          <button
            type="button"
            data-page-bar-action=""
            onClick={p.action.onPress}
            className={`shrink-0 ${TEXT_BUTTON}`}
          >
            {p.action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
  return <>{target ? createPortal(bar, target) : bar}</>;
}
