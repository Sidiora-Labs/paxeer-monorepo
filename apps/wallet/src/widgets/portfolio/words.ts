'use client';

/**
 * The wording of the Wallet tab and the token page (catalogue group `portfolio`).
 * Outside a locale provider (the unit cases) the English group is used.
 */

import { en, type MessageCatalog } from '@/lib/locale/messages';
import { useLocale } from '@/providers/LocaleProvider';

export type PortfolioWords = MessageCatalog['portfolio'];

export function usePortfolioWords(): PortfolioWords {
  // `useLocale` reads its context first and throws only after it, so the hook order holds either way.
  try {
    return useLocale().t.portfolio;
  } catch {
    return en.portfolio;
  }
}

/** Fills `{name}` slots of a catalogue text. */
export function fill(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)\}/g, (slot, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : slot
  );
}
