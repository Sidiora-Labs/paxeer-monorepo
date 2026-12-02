'use client';

import { type ReactNode, useId, useRef } from 'react';
import { cn } from '@/lib/cn';
import { Button } from '../primitives';
import { ModalLayer } from './ModalLayer';
import { OVERLAY } from './styles';

export interface AlertDialogProps {
  open: boolean;
  onClose(): void;
  title: string;
  children: ReactNode;
  cancelLabel: string;
  actionLabel: string;
  onAction(): void;
  tone?: 'default' | 'destructive';
  busy?: boolean;
  /** The action is shown in its place with its label but cannot be taken (nor by Enter); Cancel and Escape stay. */
  actionDisabled?: boolean;
}

/**
 * A question that needs an answer: `role="alertdialog"`, 420 wide, no close on a scrim press. Escape and
 * Cancel call `onClose`; the action calls `onAction`. While `busy` both buttons are disabled, the action shows
 * its busy form and Escape does nothing. With `actionDisabled` the action stays in place, disabled. Focus starts
 * on Cancel for a destructive tone or a disabled action, else on the action.
 */
export function AlertDialog({
  open,
  onClose,
  title,
  children,
  cancelLabel,
  actionLabel,
  onAction,
  tone = 'default',
  busy = false,
  actionDisabled = false,
}: AlertDialogProps): JSX.Element | null {
  const titleId = useId();
  const bodyId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const hasBody = children !== null && children !== undefined && children !== false && children !== '';

  return (
    <ModalLayer
      open={open}
      role="alertdialog"
      dismissOnScrim={false}
      onDismiss={() => {
        if (!busyRef.current) onClose();
      }}
      labelledBy={titleId}
      describedBy={hasBody ? bodyId : undefined}
      widthClass={OVERLAY.dialogWidth[420]}
      panelClassName={OVERLAY.alertPanel}
      fallbackFocus={titleRef}
      initialFocus={(panel) =>
        panel.querySelector<HTMLElement>(
          tone === 'destructive' || actionDisabled ? '[data-overlay-cancel]' : '[data-overlay-action]'
        )
      }
      data-overlay="alertdialog"
    >
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className={cn(OVERLAY.alertTitle)}>
        {title}
      </h2>
      {hasBody && (
        <div id={bodyId} className={OVERLAY.alertBody}>
          {children}
        </div>
      )}
      <div className={OVERLAY.alertActions}>
        <Button
          variant="secondary"
          size="inline"
          disabled={busy}
          onClick={onClose}
          className={OVERLAY.alertButton}
          data-overlay-cancel=""
        >
          {cancelLabel}
        </Button>
        <Button
          variant={tone === 'destructive' ? 'danger' : 'primary'}
          size="inline"
          loading={busy}
          disabled={actionDisabled}
          onClick={onAction}
          className={OVERLAY.alertButton}
          data-overlay-action=""
        >
          {actionLabel}
        </Button>
      </div>
    </ModalLayer>
  );
}
