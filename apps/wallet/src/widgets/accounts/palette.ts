'use client';

/**
 * The command palette's accounts group: "Copy address" of the current account (the copy
 * toast confirms it). The palette reads the list each time it opens; `useAccountsPalette`
 * keeps the snapshot current while an accounts or settings view is mounted.
 */

import { useEffect } from 'react';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import { shortForm } from '@/components/ui/kit-styles';

import {
  readAccountPalette,
  updateAccountPalette,
  type AccountPaletteSnapshot,
} from './paletteAccount';
export { clearAccountsPalette, syncPaletteAccount } from './paletteAccount';

export function accountPaletteItems(): PaletteItem[] {
  const current = readAccountPalette();
  if (!current || !current.address) return [];
  return [
    {
      id: 'copy-address',
      group: 'accounts',
      title: current.copyAddress,
      hint: `${current.name} · ${shortForm(current.address)}`,
      keywords: [current.name, current.address, 'address', 'copy'],
      run: (shell) => {
        if (readAccountPalette() !== current) return;
        void navigator.clipboard
          ?.writeText(current.address)
          .then(() => shell.toast({ title: current.copied }))
          .catch(() => undefined);
      },
    },
  ];
}

registerPaletteItems('accounts', accountPaletteItems);

/** Keeps the palette's accounts group on the current account and its words. */
export function useAccountsPalette(next: AccountPaletteSnapshot): void {
  const { address, name, copyAddress, copied } = next;
  useEffect(() => {
    updateAccountPalette({ address, name, copyAddress, copied });
  }, [address, name, copyAddress, copied]);
}
