'use client';

/**
 * Command palette items of the swap view: "Swap settings" opens the swap page with its slippage popover. "Swap"
 * itself is one of the palette's built-in actions and is not registered again here.
 *
 * The slippage overlay opened from the palette hands its closer to the swap view through `takePaletteCloser`, so
 * the view closes it the same way as one it opened itself.
 */
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';

/** The overlay id of the slippage settings (the swap view's `OVERLAY.slippage`). */
export const SLIPPAGE_OVERLAY = 'slippage';

const closers = new Map<string, () => void>();

/** The closer of an overlay the palette opened, handed over once. */
export function takePaletteCloser(id: string): (() => void) | undefined {
  const close = closers.get(id);
  closers.delete(id);
  return close;
}

function words() {
  const lang = typeof document === 'undefined' ? DEFAULT_LOCALE : document.documentElement.lang;
  return getMessages(isValidLocale(lang) ? lang : DEFAULT_LOCALE).swap;
}

/** The palette items of the swap view (exported for its cases). */
export function swapPaletteItems(text: {
  settings: string;
  slippage: string;
  slippageTitle: string;
}): PaletteItem[] {
  return [
    {
      id: 'swap-settings',
      group: 'settings',
      title: text.settings,
      keywords: [text.slippage, text.slippageTitle],
      run(shell) {
        shell.navigate({ screen: 'swap' });
        closers.set(SLIPPAGE_OVERLAY, shell.openOverlay(SLIPPAGE_OVERLAY));
      },
    },
  ];
}

export function registerSwapPaletteItems(): () => void {
  return registerPaletteItems('swap', () => {
    try {
      return swapPaletteItems(words());
    } catch {
      return [];
    }
  });
}

if (typeof window !== 'undefined') registerSwapPaletteItems();
