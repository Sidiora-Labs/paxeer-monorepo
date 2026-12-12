'use client';
import { launchpadMedia } from '@/app/presentation-tokens';
import type { LucideIcon } from 'lucide-react';
import { Activity, ChartColumn, ChevronDown, Coins, Flame, Rocket, Sparkles, Zap } from 'lucide-react';
import type { RankingCategory } from '@/core/market/use-rankings';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { edgeFadeAttributes, edgeFadeClass, useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { DropdownMenu, type MenuItem } from '@/ui/primitives';
import type { SortState } from './sort';
import { useMediaQuery } from './use-visible';

export type PresetId = 'movers' | 'new' | 'trending' | 'volume' | 'breakout' | 'unusual' | 'mcap';

export interface Preset {
  id: PresetId;
  label: string;
  icon: LucideIcon;
  /** Ranking snapshot the preset reads (IF_RANKINGS category). */
  category: RankingCategory;
  /** Client-side order applied on top of the snapshot; null keeps the server rank. */
  defaultSort: SortState;
  description: string;
  emptyDescription: string;
}

export const presets: readonly Preset[] = Object.freeze([
  { id: 'trending', label: 'Trending', icon: Flame, category: 'trending', defaultSort: null, description: 'Hottest coins right now', emptyDescription: 'Trending lists the highest-ranked coins right now.' },
  { id: 'new', label: 'New', icon: Sparkles, category: 'new', defaultSort: null, description: 'Newest coins', emptyDescription: 'New lists the newest coins.' },
  { id: 'movers', label: 'Movers', icon: Rocket, category: 'movers', defaultSort: null, description: 'Biggest price moves right now', emptyDescription: 'Movers lists coins with strong price moves outside Trending.' },
  { id: 'volume', label: 'Volume', icon: ChartColumn, category: 'volume', defaultSort: null, description: 'Most traded coins', emptyDescription: 'Volume lists the most traded coins.' },
  { id: 'breakout', label: 'Breakout', icon: Zap, category: 'breakout', defaultSort: null, description: 'Coins breaking out', emptyDescription: 'Breakout lists coins gaining momentum.' },
  { id: 'unusual', label: 'Unusual', icon: Activity, category: 'unusual', defaultSort: null, description: 'Coins with unusual activity', emptyDescription: 'Unusual lists coins with unusual trading activity.' },
  { id: 'mcap', label: 'Market cap', icon: Coins, category: 'trending', defaultSort: { key: 'mcap', direction: 'desc' }, description: 'Trending coins by market cap', emptyDescription: 'Market cap lists Trending coins by market cap.' },
]);

export const defaultPreset: Preset = presets[0];

export function presetFor(value: string | null | undefined): Preset {
  return presets.find(preset => preset.id === value) ?? defaultPreset;
}

export function presetHref(preset: Preset): string {
  return preset.id === defaultPreset.id ? '/explore' : `/explore?preset=${preset.id}`;
}

/**
 * Responsive slots of the tab row. Below md the row is one menu named after the chosen preset;
 * the first three presets are inline from md, the rest from xl. Whatever is not inline lives in "More".
 */
export type PresetTier = 'md' | 'xl';

export function presetTier(index: number): PresetTier {
  return index <= 2 ? 'md' : 'xl';
}

const inlineClass: Record<PresetTier, string> = {
  md: 'hidden md:flex',
  xl: 'hidden xl:flex',
};

/** Presets that sit in the menu at a viewport tier (narrow: below md, medium: md to xl, wide: xl and up). */
export function overflowPresets(viewport: 'narrow' | 'medium' | 'wide'): readonly Preset[] {
  if (viewport === 'narrow') return presets;
  return presets.filter((_, index) => viewport === 'medium' && presetTier(index) === 'xl');
}

/* Plain words 24 px apart; the chosen one has primary text and a 2 px underline that sits on the row's hairline rule. */
const tabClass = 'relative inline-flex h-full items-center whitespace-nowrap text-base font-semibold transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-focus after:absolute after:inset-x-0 after:-bottom-px after:z-10 after:rounded-pill';
const tabIdle = 'text-text-muted hover:text-text';
const tabActive = 'text-text after:h-0.5 after:bg-text';

export interface PresetTabsProps {
  active: PresetId;
  className?: string;
}

export function PresetTabs({ active, className }: PresetTabsProps) {
  const medium = useMediaQuery(launchpadMedia.medium);
  const wide = useMediaQuery(launchpadMedia.extraLarge);
  const viewport = wide ? 'wide' : medium ? 'medium' : 'narrow';
  const activeIndex = Math.max(0, presets.findIndex(preset => preset.id === active));
  const activePreset = presets[activeIndex];
  /* From md to xl the More trigger carries the chosen preset's name when that preset is folded into it. */
  const folded = presetTier(activeIndex) === 'xl';
  const row = useScrollEdges<HTMLElement>(viewport);
  const items: MenuItem[] = overflowPresets(viewport).map(preset => (
    { id: preset.id, label: preset.label, href: presetHref(preset), selected: preset.id === active }
  ));

  return (
    <nav ref={row.ref} {...edgeFadeAttributes(row)} aria-label="Explore presets" className={cn('scrollbar-none min-w-0 self-stretch overflow-x-auto md:overflow-visible', edgeFadeClass, className)}>
      {/* Capped at the row's width, so on a phone the chosen preset's name truncates in its menu chip instead of overflowing. */}
      <div className="inline-flex h-full max-w-full flex-nowrap items-center gap-6 md:max-w-none">
        {/* Below md every preset lives in the menu, so the empty list takes no room in the row. */}
        <ul className="hidden h-full min-w-0 flex-nowrap items-stretch gap-6 md:flex">
          {presets.map((preset, index) => {
            const selected = preset.id === active;
            return (
              <li key={preset.id} className={cn('shrink-0', inlineClass[presetTier(index)])}>
                <Link prefetch={false}
                  href={presetHref(preset)}
                  aria-current={selected ? 'page' : undefined}
                  title={preset.description}
                  className={cn(tabClass, selected ? tabActive : tabIdle)}
                >
                  {preset.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <DropdownMenu
          label={viewport === 'narrow' ? `Preset, ${activePreset.label}` : 'More presets'}
          menuLabel={viewport === 'narrow' ? 'Explore presets' : 'More explore presets'}
          align="start"
          size="sm"
          items={items}
          className="h-full min-w-0 shrink md:shrink-0 xl:hidden"
          triggerClassName={cn(
            /* Phone: a compact chip-like menu; from md: a word of the tab row. */
            'h-control-height-sm min-w-0 max-w-full gap-1 rounded-xs bg-surface-2 px-2.5 font-semibold text-text [&_svg]:size-icon-sm [&_svg]:shrink-0',
            'md:relative md:h-full md:rounded-none md:bg-transparent md:px-0 md:text-base md:hover:bg-transparent',
            'md:after:absolute md:after:inset-x-0 md:after:-bottom-px md:after:z-10 md:after:rounded-pill',
            folded ? 'md:text-text md:after:h-0.5 md:after:bg-text' : 'md:text-text-muted md:hover:text-text',
          )}
          trigger={(
            <>
              <span className="truncate md:hidden">{activePreset.label}</span>
              <span className="hidden md:inline">{folded ? activePreset.label : 'More'}</span>
              <ChevronDown aria-hidden="true" />
            </>
          )}
        />
      </div>
    </nav>
  );
}
