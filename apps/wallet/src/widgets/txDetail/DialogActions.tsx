'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OVERLAY } from '@/components/ui/overlay/styles';

export function DialogActions({ children }: { children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const panel = anchor.current?.closest('[role="dialog"]');
    if (!panel) return;
    const slot = document.createElement('div');
    slot.setAttribute('data-overlay-footer', '');
    slot.className = OVERLAY.dialogFooter;
    panel.appendChild(slot);
    setFooter(slot);
    return () => slot.remove();
  }, []);

  return (
    <>
      <span ref={anchor} hidden />
      {footer && createPortal(children, footer)}
    </>
  );
}
