'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import { Checkbox } from '@/components/ui/controls';
import { IconDisc } from '@/components/ui/identity';
import { ActionSheet, Button, Dialog as KitDialog } from '@/components/ui/primitives';
import {
  hideSiblings,
  lockScroll,
  pushLayer,
  restoreFocus,
  trapTab,
} from '@/components/ui/overlay/layers';
import { useOverlayRoot } from '@/components/ui/overlay/presence';
import { OVERLAY } from '@/components/ui/overlay/styles';
import { cn } from '@/lib/cn';
import { useInterface } from '@/theme/interface';
import { useSetupWords } from './wording';

function DesktopPrompt({
  open,
  title,
  children,
  cancelLabel,
  actionLabel,
  onClose,
  onAction,
  busy = false,
  actionDisabled = false,
  alternative,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  cancelLabel: string;
  actionLabel: string;
  onClose(): void;
  onAction(): void;
  busy?: boolean;
  actionDisabled?: boolean;
  alternative?: ReactNode;
}) {
  const W = useSetupWords();
  const root = useOverlayRoot(open);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };
  const dismiss = () => {
    if (!latest.current.busy) latest.current.onClose();
  };
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!root || !node) return;
    const opener = document.activeElement;
    const show = typeof node.showModal === 'function';
    if (show) node.showModal();
    else node.setAttribute('open', '');
    const reveal = hideSiblings(root);
    const unlock = lockScroll(root);
    const pop = pushLayer({
      kind: 'alertdialog',
      contains: (target) => node.contains(target),
      onEscape: dismiss,
      onOutsidePress: () => {},
      onTab: (event) => trapTab(event, node, node),
    });
    node.querySelector<HTMLButtonElement>('[data-setup-cancel]')?.focus({ preventScroll: true });
    return () => {
      pop();
      unlock();
      reveal();
      if (show && node.open) node.close();
      restoreFocus(opener);
    };
  }, [root]);
  if (!open || !root) return null;
  return createPortal(
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      tabIndex={-1}
      data-setup-prompt=""
      className={cn(
        OVERLAY.dialogPanel,
        OVERLAY.dialogWidth[420],
        OVERLAY.alertPanel,
        'fixed inset-0 m-auto backdrop:bg-pax-scrim-desktop backdrop:backdrop-blur-[var(--blur-scrim-desktop)]'
      )}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          dismiss();
        } else if (event.key === 'Tab')
          trapTab(event.nativeEvent, event.currentTarget, event.currentTarget);
      }}
    >
      <h2 id={titleId} className={OVERLAY.alertTitle}>
        {title}
      </h2>
      <div id={bodyId} className={OVERLAY.alertBody}>
        {children}
      </div>
      <div className={OVERLAY.alertActions}>
        <Button
          data-setup-cancel=""
          variant="secondary"
          size="inline"
          disabled={busy}
          onClick={onClose}
        >
          {cancelLabel}
        </Button>
        <Button
          variant="danger"
          size="inline"
          disabled={actionDisabled}
          loading={busy}
          busyLabel={W.saving}
          onClick={onAction}
        >
          {actionLabel}
        </Button>
      </div>
      {alternative}
    </dialog>,
    root
  );
}

/** Leaving a flow with entered values: Discard or Keep editing (focus starts on Keep editing). */
export function DiscardPrompt({
  open,
  onDiscard,
  onKeep,
}: {
  open: boolean;
  onDiscard(): void;
  onKeep(): void;
}) {
  const W = useSetupWords();
  const desktop = useInterface() === 'desktop';
  if (desktop) {
    return (
      <DesktopPrompt
        open={open}
        onClose={onKeep}
        title={W.discardTitle}
        cancelLabel={W.keepEditing}
        actionLabel={W.discard}
        onAction={onDiscard}
      >
        {W.discardBody}
      </DesktopPrompt>
    );
  }
  return (
    <ActionSheet
      open={open}
      onClose={onKeep}
      title={W.discardTitle}
      message={W.discardBody}
      cancelLabel={W.keepEditing}
      actions={[{ label: W.discard, onSelect: onDiscard, destructive: true }]}
    />
  );
}

export type ReplaceSubject = 'phrase' | 'key' | 'create';

/**
 * The replace path, stated in plain words before anything is written.
 * `replace`: the device holds a wallet; this flow replaces it. `loss`: the new wallet is a different one and the
 * old one is lost unless the user holds its phrase or key; the action waits for the user's tick.
 */
export function ReplacePrompt({
  open,
  stage,
  subject,
  busy,
  onConfirm,
  onCancel,
  onUnlock,
}: {
  open: boolean;
  stage: 'replace' | 'loss';
  subject: ReplaceSubject;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
  onUnlock(): void;
}) {
  const W = useSetupWords();
  const desktop = useInterface() === 'desktop';
  const [held, setHeld] = useState(false);
  useEffect(() => {
    setHeld(false);
  }, [open, stage]);

  if (stage === 'replace') {
    const body =
      subject === 'key'
        ? W.replaceBodyKey
        : subject === 'create'
          ? W.replaceBodyCreate
          : W.replaceBodyPhrase;
    if (desktop) {
      return (
        <DesktopPrompt
          open={open}
          onClose={onCancel}
          title={W.replaceTitle}
          cancelLabel={W.keepWallet}
          actionLabel={W.replaceAction}
          onAction={onConfirm}
          busy={busy}
          alternative={
            <Button variant="text" disabled={busy} onClick={onUnlock}>
              {W.unlockIt}
            </Button>
          }
        >
          {body}
        </DesktopPrompt>
      );
    }
    return (
      <KitDialog
        variant="sheet"
        closeLabel={W.close}
        open={open}
        onClose={onCancel}
        closeDisabled={busy}
        title={W.replaceTitle}
        description={body}
        footer={
          <div className="flex flex-col gap-2">
            <Button variant="danger" loading={busy} busyLabel={W.saving} onClick={onConfirm}>
              {W.replaceAction}
            </Button>
            <Button variant="text" disabled={busy} onClick={onCancel}>
              {W.keepWallet}
            </Button>
            <Button variant="text" disabled={busy} onClick={onUnlock}>
              {W.unlockIt}
            </Button>
          </div>
        }
      >
        <span />
      </KitDialog>
    );
  }

  const title =
    subject === 'key'
      ? W.lossTitleKey
      : subject === 'create'
        ? W.lossTitleCreate
        : W.lossTitlePhrase;
  const check = subject === 'key' ? W.lossCheckKey : W.lossCheckPhrase;
  const body = (
    <div className="flex flex-col gap-4">
      <p className="text-callout text-pax-secondary">{W.lossBody}</p>
      <Checkbox checked={held} onCheckedChange={setHeld} disabled={busy}>
        <span>{check}</span>
      </Checkbox>
    </div>
  );
  const confirm = (
    <Button
      variant="danger"
      size={desktop ? 'inline' : 'block'}
      disabled={!held}
      loading={busy}
      busyLabel={W.saving}
      onClick={() => {
        if (held) onConfirm();
      }}
    >
      {W.replaceAction}
    </Button>
  );
  if (desktop) {
    return (
      <DesktopPrompt
        open={open}
        onClose={onCancel}
        title={title}
        cancelLabel={W.keepWallet}
        actionLabel={W.replaceAction}
        onAction={() => {
          if (held) onConfirm();
        }}
        actionDisabled={!held}
        busy={busy}
      >
        {body}
      </DesktopPrompt>
    );
  }
  return (
    <KitDialog
      closeLabel={W.close}
      variant="sheet"
      open={open}
      onClose={onCancel}
      closeDisabled={busy}
      title={title}
      icon={
        <IconDisc role="danger" size={56}>
          <AlertTriangle aria-hidden="true" className="size-icon-lg" />
        </IconDisc>
      }
      footer={
        <div className="flex flex-col gap-2">
          {confirm}
          <Button variant="text" disabled={busy} onClick={onCancel}>
            {W.keepWallet}
          </Button>
        </div>
      }
    >
      {body}
    </KitDialog>
  );
}
