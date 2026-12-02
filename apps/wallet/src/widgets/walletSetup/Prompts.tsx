'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Checkbox } from '@/components/ui/controls';
import { IconDisc } from '@/components/ui/identity';
import { ActionSheet, Button, Dialog as KitDialog } from '@/components/ui/primitives';
import { AlertDialog, Dialog } from '@/components/ui/overlay';
import { useInterface } from '@/theme/interface';
import { WORDING as W } from './wording';

/** Leaving a flow with entered values: Discard or Keep editing (focus starts on Keep editing). */
export function DiscardPrompt({ open, onDiscard, onKeep }: { open: boolean; onDiscard(): void; onKeep(): void }) {
  const desktop = useInterface() === 'desktop';
  if (desktop) {
    return (
      <AlertDialog
        open={open}
        onClose={onKeep}
        title={W.discardTitle}
        cancelLabel={W.keepEditing}
        actionLabel={W.discard}
        onAction={onDiscard}
        tone="destructive"
      >
        {W.discardBody}
      </AlertDialog>
    );
  }
  return (
    <ActionSheet
      open={open}
      onClose={onKeep}
      title={W.discardTitle}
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
}: {
  open: boolean;
  stage: 'replace' | 'loss';
  subject: ReplaceSubject;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  const desktop = useInterface() === 'desktop';
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!open) setHeld(false);
  }, [open, stage]);

  if (stage === 'replace') {
    const body = subject === 'key' ? W.replaceBodyKey : subject === 'create' ? W.replaceBodyCreate : W.replaceBodyPhrase;
    if (desktop) {
      return (
        <AlertDialog
          open={open}
          onClose={onCancel}
          title={W.replaceTitle}
          cancelLabel={W.cancel}
          actionLabel={W.replaceAction}
          onAction={onConfirm}
          tone="destructive"
          busy={busy}
        >
          {body}
        </AlertDialog>
      );
    }
    return (
      <KitDialog
        variant="sheet"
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
              {W.cancel}
            </Button>
          </div>
        }
      >
        <span />
      </KitDialog>
    );
  }

  const title = subject === 'key' ? W.lossTitleKey : subject === 'create' ? W.lossTitleCreate : W.lossTitlePhrase;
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
      <Dialog
        open={open}
        onClose={() => {
          if (!busy) onCancel();
        }}
        title={title}
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="secondary" size="inline" disabled={busy} onClick={onCancel}>
              {W.cancel}
            </Button>
            {confirm}
          </div>
        }
      >
        {body}
      </Dialog>
    );
  }
  return (
    <KitDialog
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
            {W.cancel}
          </Button>
        </div>
      }
    >
      {body}
    </KitDialog>
  );
}
