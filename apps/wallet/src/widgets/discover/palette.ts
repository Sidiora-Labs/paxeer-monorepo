import { createElement } from 'react';
import { ExternalLink } from 'lucide-react';
import type { Locale } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { explorerUrl, openExplorerPath } from '@/lib/security/navigation';
import { preferencesRepository } from '@/platform/storage/repositories';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import { DISCOVER_MESSAGES } from './discoverApps';

export function discoverPaletteItems(locale: Locale): readonly PaletteItem[] {
  const words = DISCOVER_MESSAGES[locale];
  return [
    {
      id: 'token-rankings',
      group: 'pages',
      title: words.rankings,
      hint: words.rankingsHint,
      keywords: ['tokens', 'rankings', 'trending', 'top', 'volume', 'movers', 'market'],
      run: (shell) => shell.push({ name: 'discover-tokens' }),
    },
    ...(explorerUrl()
      ? [
          {
            id: 'explorer',
            group: 'actions' as const,
            title: getMessages(locale).settings.viewOnExplorer,
            hint: words.explorerHint,
            icon: createElement(ExternalLink, { 'aria-hidden': true, className: 'size-glyph' }),
            keywords: ['explorer', 'blocks', 'transactions', 'scan'],
            run: () => {
              openExplorerPath('');
            },
          },
        ]
      : []),
  ];
}

export const DISCOVER_PALETTE_ITEMS = discoverPaletteItems('en');

registerPaletteItems('discover', () => discoverPaletteItems(preferencesRepository.read().language));
