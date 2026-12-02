'use client';

/**
 * The command palette's tokens group: every token the Wallet tab shows, opening its token page.
 * The palette reads the list each time it opens; the Wallet tab keeps the snapshot current.
 */

import { useEffect } from 'react';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import type { TokenRowModel } from './tokenRows';

let snapshot: readonly TokenRowModel[] = [];
let hint = '';

function items(): PaletteItem[] {
  return snapshot.map((row) => ({
    id: row.id || row.symbol,
    group: 'tokens',
    title: row.name,
    hint: hint ? `${row.symbol} · ${hint}` : row.symbol,
    keywords: [row.symbol, row.name, row.id].filter(Boolean),
    run: (shell) => shell.push({ name: 'token-detail', token: row.id, symbol: row.symbol }),
  }));
}

registerPaletteItems('portfolio', items);

/** Keeps the palette's tokens current with the rows the Wallet tab has read. */
export function usePaletteTokens(rows: readonly TokenRowModel[], paletteHint: string): void {
  useEffect(() => {
    snapshot = rows;
    hint = paletteHint;
  }, [rows, paletteHint]);
}
