import { SURFACE_ROUTES, type SurfaceId } from '@/surfaces/routes';

/** The launchpad site the Launchpad entry opens in a new tab. */
export const LAUNCHPAD_SITE = 'https://www.kindlelaunch.com';

export type DiscoverAppTarget =
  | { kind: 'external'; url: string }
  | { kind: 'explorer' }
  | { kind: 'names' }
  | { kind: 'surface'; href: string };

export interface DiscoverApp {
  id: string;
  title: string;
  sub: string;
  /** Artwork under the wallet's public path, or a surface glyph drawn by the view. */
  art?: string;
  surface?: SurfaceId;
  target: DiscoverAppTarget;
  /** Opens outside the wallet in a new tab. */
  leaves: boolean;
  /** Two-line description on a featured card. */
  about?: string;
}

export const DISCOVER_APPS: readonly DiscoverApp[] = [
  {
    id: 'launchpad-site',
    title: 'Launchpad',
    sub: 'Launch and trade tokens',
    art: '/wallet/Kindle-Launch-logo-dark.webp',
    target: { kind: 'external', url: LAUNCHPAD_SITE },
    leaves: true,
  },
  {
    id: 'explorer',
    title: 'PaxScan',
    sub: 'Explorer for the Paxeer network',
    art: '/wallet/paxscan.svg',
    target: { kind: 'explorer' },
    leaves: true,
  },
  {
    id: 'names',
    title: 'PNS',
    sub: '.pax names on Paxeer Network',
    art: '/wallet/pns.svg',
    target: { kind: 'names' },
    leaves: false,
  },
  ...SURFACE_ROUTES.map((route) => ({
    id: `surface-${route.id}`,
    title: route.label,
    sub: route.description,
    surface: route.id,
    target: { kind: 'surface', href: route.href } as DiscoverAppTarget,
    leaves: false,
  })),
];

function surfaceApp(id: SurfaceId): DiscoverApp {
  const app = DISCOVER_APPS.find((entry) => entry.surface === id);
  if (!app) throw new Error(`Discover app ${id} is missing`);
  return app;
}

/** Featured carousel cards, in order; the names card never shows the apps row's short title. */
export const FEATURED_APPS: readonly DiscoverApp[] = [
  {
    ...DISCOVER_APPS[0],
    about: 'Create a token with its own pool and trade it from the first block.',
  },
  { ...surfaceApp('exchange'), about: 'Trade Paxeer markets with limit orders and margin.' },
  { ...surfaceApp('bridge'), about: 'Move your assets from Paxeer to other networks.' },
  { ...DISCOVER_APPS[1], about: 'Look up blocks, transactions, tokens and addresses.' },
  {
    ...DISCOVER_APPS[2],
    title: 'Paxeer Name Service',
    about: 'Register a .pax name and use it in place of your address.',
  },
];

export const BANNER_SLIDES = [
  { src: '/wallet/1c56896f-202b-4da0-a145-5e469abf0f85.png', alt: 'Paxeer Banner 1' },
  { src: '/wallet/6751fc7c-8b71-48f5-b454-c34299955eb3.png', alt: 'Paxeer Banner 2' },
] as const;

/** Apps matching a query (case-insensitive substring of title or sub). */
export function matchApps(query: string): DiscoverApp[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return DISCOVER_APPS.filter(
    (app) => app.title.toLowerCase().includes(needle) || app.sub.toLowerCase().includes(needle)
  );
}
