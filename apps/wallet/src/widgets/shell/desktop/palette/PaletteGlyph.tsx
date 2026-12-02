'use client';

import {
  ArrowLeftRight,
  Bell,
  ChartCandlestick,
  Clock,
  Coins,
  Command,
  Compass,
  Contact,
  Fuel,
  Hexagon,
  Hourglass,
  Info,
  KeyRound,
  LayoutGrid,
  Lock,
  type LucideIcon,
  Monitor,
  Moon,
  Network,
  Palette,
  QrCode,
  Rocket,
  Search,
  Send,
  Settings,
  Shield,
  SlidersHorizontal,
  Sun,
  User,
  Wallet,
  Waypoints,
  Zap,
} from 'lucide-react';
import { ICON_STROKE } from '@/theme/tokens';
import type { PaletteGroup } from './registry';

/** The palette's glyphs: one outline set, drawn at the slot's size with the kit's stroke. */
const GLYPHS = {
  wallet: Wallet,
  swap: ArrowLeftRight,
  clock: Clock,
  compass: Compass,
  hexagon: Hexagon,
  settings: Settings,
  chart: ChartCandlestick,
  bridge: Waypoints,
  rocket: Rocket,
  gas: Fuel,
  search: Search,
  zap: Zap,
  send: Send,
  'qr-code': QrCode,
  user: User,
  sliders: SlidersHorizontal,
  palette: Palette,
  network: Network,
  bell: Bell,
  profile: Contact,
  shield: Shield,
  lock: Lock,
  hourglass: Hourglass,
  key: KeyRound,
  info: Info,
  // The header theme button's glyphs: light, dark, the display.
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  'layout-grid': LayoutGrid,
  command: Command,
  coins: Coins,
} satisfies Record<string, LucideIcon>;

export type PaletteGlyphName = keyof typeof GLYPHS;

/** The glyph of an item that passes none, one per group. */
export const GROUP_GLYPH: Readonly<Record<PaletteGroup, PaletteGlyphName>> = {
  pages: 'layout-grid',
  actions: 'command',
  accounts: 'wallet',
  tokens: 'coins',
  settings: 'settings',
  contacts: 'profile',
};

/** The stroke every glyph in the palette is drawn with (the kit's resting icon stroke). */
export const PALETTE_STROKE = ICON_STROKE.tab;

/** A glyph of the palette's set; it fills its slot. */
export function PaletteGlyph({ name }: { name: PaletteGlyphName }) {
  const Icon = GLYPHS[name];
  return <Icon aria-hidden="true" className="size-full" strokeWidth={PALETTE_STROKE} />;
}
