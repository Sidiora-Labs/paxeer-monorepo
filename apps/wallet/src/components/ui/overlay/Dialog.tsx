'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from '../controls';
import { AlertDialog } from './AlertDialog';
import { firstField } from './layers';
import { ModalLayer } from './ModalLayer';
import { OVERLAY } from './styles';
import { DIALOG_LABELS, type DialogLabels } from './wording';

export interface DialogProps {
  open: boolean;
  onClose(): void;
  title: string;
  width?: 420 | 480 | 512;
  children: ReactNode;
  footer?: ReactNode;
  onBack?(): void;
  dirty?: boolean;
  hideTitle?: boolean;
  /** The words of the header controls and the discard prompt; English defaults in `wording.ts`. */
  labels?: DialogLabels;
}


/**
 * Modal dialog of the desktop interface: centred, 420 / 480 / 512 wide, header row (optional back, title,
 * close), a body that scrolls and an optional pinned footer; it always fits the window, the body scrolls when
 * the content is taller. Escape, a scrim press and the close control close it; while `dirty` they first ask to
 * discard. Focus starts on the first field of the body, else on the title, stays inside and returns to the
 * opener.
 */
export function Dialog({
  open,
  onClose,
  title,
  width = 420,
  children,
  footer,
  onBack,
  dirty = false,
  hideTitle = false,
  labels,
}: DialogProps): JSX.Element | null {
  const words = { ...DIALOG_LABELS, ...labels };
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!open) setAsking(false);
  }, [open]);

  const requestClose = () => {
    if (dirtyRef.current) setAsking(true);
    else onClose();
  };

  return (
    <>
      <ModalLayer
        open={open}
        role="dialog"
        dismissOnScrim
        onDismiss={requestClose}
        labelledBy={titleId}
        widthClass={OVERLAY.dialogWidth[width]}
        fallbackFocus={titleRef}
        initialFocus={() => (body.current ? firstField(body.current) : null) ?? titleRef.current}
        data-overlay="dialog"
      >
        <div className={OVERLAY.dialogHeader} data-overlay-header="">
          {onBack && (
            <IconButton label={words.back} onClick={onBack} className={OVERLAY.dialogHeaderControl}>
              <ChevronLeft aria-hidden="true" />
            </IconButton>
          )}
          <h2
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className={cn(OVERLAY.dialogTitle, hideTitle && 'sr-only')}
          >
            {title}
          </h2>
          <IconButton
            label={words.close}
            onClick={requestClose}
            className={cn(OVERLAY.dialogHeaderControl, OVERLAY.dialogClose)}
            data-overlay-close=""
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
        <div ref={body} className={OVERLAY.dialogBody} data-overlay-body="">
          {children}
        </div>
        {footer !== undefined && footer !== null && (
          <div className={OVERLAY.dialogFooter} data-overlay-footer="">
            {footer}
          </div>
        )}
      </ModalLayer>
      <AlertDialog
        open={open && asking}
        onClose={() => setAsking(false)}
        title={words.discardTitle}
        cancelLabel={words.keepEditing}
        actionLabel={words.discard}
        tone="destructive"
        onAction={() => {
          setAsking(false);
          onClose();
        }}
      >
        {null}
      </AlertDialog>
    </>
  );
}
