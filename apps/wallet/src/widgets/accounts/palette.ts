'use client';

/**
 * The command palette's accounts group: "Copy address" of the current account (the copy
 * toast confirms it). The palette reads the list each time it opens; `useAccountsPalette`
 * keeps the snapshot current while an accounts or settings view is mounted.
 */

import { useEffect } from 'react';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import type { ListedAccount } from '@/wallet/WalletProvider';
import { accountActionCancelled } from './accountFacts';
import { W } from './wording';
import { shortForm } from '@/components/ui/kit-styles';

import {
  readAccountPalette,
  updateAccountPalette,
  type AccountPaletteSnapshot,
} from './paletteAccount';
export { clearAccountsPalette, syncPaletteAccount } from './paletteAccount';

interface AccountPaletteListing {
  readonly accounts: readonly ListedAccount[];
  readonly activeId: string | undefined;
  readonly select: (id: string) => Promise<void>;
}
let listing: (AccountPaletteListing & { address: string }) | null = null;

export function accountPaletteItems(): PaletteItem[] {
  const current = readAccountPalette();
  if (!current || !current.address) return [];
  const source = listing?.address === current.address ? listing : null;
  return [
    ...(source?.accounts
      .filter((account) => !account.hidden && account.id !== source.activeId)
      .map(
        (account): PaletteItem => ({
          id: `switch-account:${account.id}`,
          group: 'accounts',
          title: account.name,
          hint: shortForm(account.address),
          keywords: [account.name, account.address],
          run: (shell) => {
            if (listing !== source || readAccountPalette() !== current) return;
            void source.select(account.id).catch((error: unknown) => {
              if (!accountActionCancelled(error))
                shell.toast({ title: W.switchFailed, variant: 'destructive' });
            });
          },
        })
      ) ?? []),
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
export function useAccountsPalette(
  next: AccountPaletteSnapshot,
  accounts?: AccountPaletteListing
): void {
  const { address, name, copyAddress, copied } = next;
  useEffect(() => {
    updateAccountPalette({ address, name, copyAddress, copied });
  }, [address, name, copyAddress, copied]);
  useEffect(() => {
    if (!accounts) return;
    const source = { ...accounts, address };
    listing = source;
    return () => {
      if (listing === source) listing = null;
    };
  }, [address, accounts]);
}
