'use client';

/**
 * The command palette's accounts group: "Copy address" of the current account (the copy
 * toast confirms it). The palette reads the list each time it opens; `useAccountsPalette`
 * keeps the snapshot current while an accounts or settings view is mounted.
 */

import { useEffect } from 'react';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import { addressInRows } from './accountFacts';

interface Snapshot {
  address: string;
  name: string;
  copyAddress: string;
  copied: string;
}

let snapshot: Snapshot | null = null;

function items(): PaletteItem[] {
  const current = snapshot;
  if (!current || !current.address) return [];
  return [
    {
      id: 'copy-address',
      group: 'accounts',
      title: current.copyAddress,
      hint: `${current.name} · ${addressInRows(current.address)}`,
      keywords: [current.name, current.address, 'address', 'copy'],
      run: (shell) => {
        void navigator.clipboard
          ?.writeText(current.address)
          .then(() => shell.toast({ title: current.copied }))
          .catch(() => undefined);
      },
    },
  ];
}

registerPaletteItems('accounts', items);

/** Keeps the palette's accounts group on the current account and its words. */
export function useAccountsPalette(next: Snapshot): void {
  const { address, name, copyAddress, copied } = next;
  useEffect(() => {
    snapshot = { address, name, copyAddress, copied };
  }, [address, name, copyAddress, copied]);
}
