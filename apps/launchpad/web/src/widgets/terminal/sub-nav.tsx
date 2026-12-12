import Link from 'next/link';
import { normalizeAddress } from '@/core/app-foundation/navigation';
import { cn } from '@/lib/utils';

export type TerminalView = 'trending' | 'portfolio' | 'track' | 'rewards' | 'trenches' | 'coin';
export type TerminalTabView = Exclude<TerminalView, 'coin'>;

export const terminalViews: ReadonlyArray<{ id: TerminalTabView; label: string }> = Object.freeze([
  { id: 'trending', label: 'Trending' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'track', label: 'Track' },
  { id: 'rewards', label: 'Rewards' },
  { id: 'trenches', label: 'Trenches' },
]);

const namedViews: ReadonlySet<string> = new Set(['trending', 'portfolio', 'track', 'rewards', 'trenches']);
const POOL = /^0x[0-9a-fA-F]{40}$/;

export function terminalViewPath(view: TerminalTabView): string {
  return view === 'trending' ? '/terminal' : `/terminal/${view}`;
}

/** The terminal coin view for a pool; throws on anything but a 0x40hex address. */
export function terminalPoolPath(pool: string): string {
  return `/terminal/${normalizeAddress(pool)}`;
}

export type TerminalSlug =
  | { kind: 'view'; view: TerminalTabView }
  | { kind: 'pool'; pool: string }
  | { kind: 'invalid' };

/** The `[slug]` segment of /terminal/<slug>: none is the trending view, a named view, or a lowercased pool address. */
export function parseTerminalSlug(slug: string | null | undefined): TerminalSlug {
  if (slug === null || slug === undefined || slug === '') return { kind: 'view', view: 'trending' };
  if (namedViews.has(slug)) return { kind: 'view', view: slug as TerminalTabView };
  if (POOL.test(slug)) return { kind: 'pool', pool: slug.toLowerCase() };
  return { kind: 'invalid' };
}

/** Which terminal view a pathname shows; null outside the terminal or for an unknown segment. */
export function terminalViewForPath(pathname: string | null): TerminalView | null {
  if (!pathname) return null;
  if (pathname === '/terminal') return 'trending';
  const match = /^\/terminal\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  const parsed = parseTerminalSlug(match[1]);
  return parsed.kind === 'view' ? parsed.view : parsed.kind === 'pool' ? 'coin' : null;
}

/**
 * Scrolls the views strip so the active tab is fully visible. On a phone the
 * strip is narrower than its tabs and the last ones (Trenches) start past the
 * right edge. Attached as the ref of the active link only, so it runs when
 * that link mounts or another tab becomes active, and needs no client hook
 * (server pages import this module's path helpers).
 */
function revealActiveTab(link: HTMLAnchorElement | null): void {
  const strip = link?.closest('nav');
  if (!link || !strip) return;
  const tab = link.getBoundingClientRect(), frame = strip.getBoundingClientRect();
  if (tab.right > frame.right) strip.scrollLeft += Math.min(tab.right - frame.right, tab.left - frame.left);
  else if (tab.left < frame.left) strip.scrollLeft -= frame.left - tab.left;
}

export default function TerminalSubNav({ active }: { active: TerminalView }) {
  return (
    <nav aria-label="Terminal views" className="sl-hairline min-w-0 overflow-x-auto scrollbar-none">
      <ul className="flex min-h-10 items-stretch max-md:justify-between">
        {terminalViews.map(view => {
          const selected = view.id === active;
          return (
            <li key={view.id} className="flex shrink-0">
              <Link prefetch={false}
                ref={selected ? revealActiveTab : undefined}
                href={terminalViewPath(view.id)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'relative inline-flex items-center whitespace-nowrap px-3 text-sm max-md:px-1.5 max-md:text-xs font-medium transition-colors duration-fast hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                  selected ? 'text-text' : 'text-text-muted hover:text-text',
                )}
              >
                {view.label}
                {selected ? <span aria-hidden="true" data-indicator className="absolute inset-x-3 bottom-0 h-0.5 bg-text" /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
