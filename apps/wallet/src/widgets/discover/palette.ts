/** Command palette items of Discover (desktop); the Discover page and the surface pages are built-in items. */
import { openExplorerPath } from '@/lib/security/navigation';
import { registerPaletteItems } from '@/widgets/shell/desktop/palette/registry';

export const DISCOVER_PALETTE_ITEMS = [
  {
    id: 'token-rankings',
    group: 'pages',
    title: 'Token rankings',
    hint: 'Ranked tokens with price, 24h change and volume',
    keywords: ['tokens', 'rankings', 'trending', 'top', 'volume', 'movers', 'market'],
    run: (shell) => shell.push({ name: 'discover-tokens' }),
  },
  {
    id: 'explorer',
    group: 'actions',
    title: 'Open explorer',
    hint: 'Blocks, transactions and tokens',
    keywords: ['explorer', 'blocks', 'transactions', 'scan'],
    run: () => openExplorerPath(''),
  },
] satisfies Parameters<typeof registerPaletteItems>[1];

registerPaletteItems('discover', DISCOVER_PALETTE_ITEMS);
