'use client';
import { ChevronDown, Clock } from 'lucide-react';
import { DropdownMenu, type MenuItem } from '@/ui/primitives';

/**
 * A panel's window choice as ONE small bordered menu (28 px high, 8 px radius): a clock, the chosen
 * window, a chevron. The hairline edge sits on the wrapper (`.home-window-menu` in home.css), so the
 * button itself keeps the borderless control look. The menu lists every window the panel offers, the chosen one checked.
 */
export function WindowMenu<T extends string>({ label, windows, value, onChange }: {
  label: string;
  windows: readonly { value: T; label: string }[];
  value: T;
  onChange(value: NoInfer<T>): void;
}) {
  const chosen = windows.find(window => window.value === value)?.label ?? value;
  const items: MenuItem[] = windows.map(window => ({ id: window.value, label: window.label, selected: window.value === value, onSelect: () => onChange(window.value) }));
  return (
    <DropdownMenu
      label={`${label}: ${chosen}`}
      menuLabel={label}
      items={items}
      size="sm"
      align="end"
      className="home-window-menu rounded-xs"
      trigger={<><Clock aria-hidden="true" className="size-icon-sm shrink-0 text-text-muted" /><span className="whitespace-nowrap tabular-nums text-text">{chosen}</span><ChevronDown aria-hidden="true" className="size-icon-sm shrink-0 text-text-muted" /></>}
      triggerClassName="h-[calc(var(--sl-control-height-sm)-2*var(--sl-edge-width))] min-h-0! gap-1 rounded-xs px-2 py-0 text-sm font-semibold"
    />
  );
}
