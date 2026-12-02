'use client';

import { useLayoutEffect } from 'react';

export interface AccountPaletteSnapshot {
  address: string;
  name: string;
  copyAddress: string;
  copied: string;
}

let snapshot: AccountPaletteSnapshot | null = null;
let accountAddress = '';

export function clearAccountsPalette(): void {
  snapshot = null;
  accountAddress = '';
}

export function syncPaletteAccount(address: string): void {
  if (accountAddress !== address) snapshot = null;
  accountAddress = address;
}

export function usePaletteAccount(address: string): void {
  useLayoutEffect(() => syncPaletteAccount(address), [address]);
}

export function readAccountPalette(): AccountPaletteSnapshot | null {
  return snapshot?.address === accountAddress ? snapshot : null;
}

export function updateAccountPalette(next: AccountPaletteSnapshot): void {
  syncPaletteAccount(next.address);
  snapshot = next.address ? next : null;
}
