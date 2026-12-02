'use client';

import { Bell, Code, Info, LogOut, Network, Palette, Shield, SlidersHorizontal, Users } from 'lucide-react';
import type { SettingsIcon } from './settingsIndex';

const ICONS = {
  sliders: SlidersHorizontal,
  palette: Palette,
  bell: Bell,
  shield: Shield,
  network: Network,
  people: Users,
  code: Code,
  info: Info,
  logout: LogOut,
} as const;

export function SettingsGlyph({ name }: { name: SettingsIcon }) {
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" />;
}
