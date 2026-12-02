'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ButtonPair, Dialog } from '@/components/ui';
import { useShell } from '@/widgets/shell/useShell';
import { W } from './wording';

export function SetupInputGuard({ children, onLeave }: { children: ReactNode; onLeave(): void }) {
  const { setDirty, interface: ui } = useShell();
  const [dirty, setEntered] = useState(false);
  const [asking, setAsking] = useState(false);
  const pendingHistory = useRef(false);
  const restoring = useRef(false);
  const permitBack = useRef(false);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);
  useEffect(() => {
    if (ui !== 'phone') return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || asking) return;
      if (document.querySelector('[role="alertdialog"], [data-ui="action-sheet-head"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (dirty) setAsking(true);
      else leave.current();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [ui, dirty, asking]);
  useEffect(() => {
    if (!dirty) return;
    const heldUrl = window.location.href;
    const back = (event: PopStateEvent) => {
      if (permitBack.current) {
        permitBack.current = false;
        return;
      }
      if (restoring.current) {
        event.stopImmediatePropagation();
        restoring.current = false;
        return;
      }
      if (window.location.href === heldUrl) return;
      event.stopImmediatePropagation();
      restoring.current = true;
      pendingHistory.current = true;
      window.history.forward();
      setAsking(true);
    };
    window.addEventListener('popstate', back, true);
    return () => window.removeEventListener('popstate', back, true);
  }, [dirty]);
  const keep = () => {
    pendingHistory.current = false;
    setAsking(false);
  };
  const discard = () => {
    setDirty(false);
    if (pendingHistory.current) {
      pendingHistory.current = false;
      permitBack.current = true;
      window.history.back();
    }
    leave.current();
  };
  return (
    <div
      className="contents"
      onInputCapture={() => setEntered(true)}
      onChangeCapture={() => setEntered(true)}
    >
      {children}
      <Dialog
        open={asking}
        onClose={keep}
        title={W.leaveTitle}
        description={W.leaveBody}
        footer={
          <ButtonPair destructive>
            <Button variant="secondary" onClick={keep}>
              {W.stay}
            </Button>
            <Button variant="danger" onClick={discard}>
              {W.leave}
            </Button>
          </ButtonPair>
        }
      >
        <span />
      </Dialog>
    </div>
  );
}
