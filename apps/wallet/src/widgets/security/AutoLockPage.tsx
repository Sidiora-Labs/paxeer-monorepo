'use client';

import type { IdleMinutes } from '@/lib/wallet/v2/session';
import { ListGroup, ListRow } from '@/components/ui';
import { useSecurityDeps } from './deps';
import { SecurityColumn } from './parts';
import { useSecurityWording } from './wording';

export const IDLE_CHOICES: readonly IdleMinutes[] = [5, 15, 30, 60];

/** Auto-lock: four tick rows; a choice applies at once (no Save) and confirms with a toast. */
export function AutoLockPage() {
  const W = useSecurityWording();
  const { wallet, shell } = useSecurityDeps();
  const current = wallet.localIdleMinutes;
  return (
    <SecurityColumn name="security/auto-lock">
      <ListGroup
        variant="inset"
        surface="raised"
        role="radiogroup"
        label={W.autoLock}
        footnote={W.autoLockFootnote}
      >
        {IDLE_CHOICES.map((minutes) => (
          <ListRow
            key={minutes}
            kind="tick"
            title={W.minutes(minutes)}
            checked={minutes === current}
            onCheckedChange={() => {
              if (minutes === current) return;
              wallet.setLocalIdleMinutes(minutes);
              shell.toast({ title: W.autoLockSaved, variant: 'success' });
            }}
          />
        ))}
      </ListGroup>
    </SecurityColumn>
  );
}
