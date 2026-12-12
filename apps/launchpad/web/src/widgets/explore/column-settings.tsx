'use client';
import { surfaceSpacing } from '@/app/presentation-tokens';
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { Button, SegmentedControl, Toggle } from '@/ui/primitives';
import type { ChangeWindow } from '@/core/market/pool-stats-display';
import type { SortKey } from './sort';
import { useMediaQuery } from './use-visible';

export type ColumnId = 'coin' | 'graph' | 'mcap' | 'change' | 'ath' | 'age' | 'volume' | 'traders' | 'txns' | 'star';
export type OptionalColumn = Exclude<ColumnId, 'coin' | 'mcap' | 'star'>;
export type ColumnVisibility = Record<OptionalColumn, boolean>;
export type Density = 'dense' | 'default' | 'comfortable';
export type ViewMode = 'table' | 'grid';

export interface ColumnSpec {
  id: ColumnId;
  /** Sentence-case header; a period column is named after the chosen period ("Change 1h"). */
  label: string;
  /** Spoken suffix that the compact header omits, e.g. "in the last 24 hours". */
  hint?: string;
  sortKey?: SortKey;
  /** The column shows the chosen statistics window. */
  period?: boolean;
  align: 'left' | 'right' | 'center';
  width: number | string;
  /** Tailwind classes hiding the column below a breakpoint. Every other column stays and the table scrolls inside its card. */
  responsive: string;
}

export const columnSpecs: readonly ColumnSpec[] = Object.freeze([
  { id: 'coin', label: 'Coin', align: 'left', width: 'auto', responsive: '' },
  { id: 'graph', label: 'Last 24h', hint: '24 hour price', align: 'left', width: surfaceSpacing(31), responsive: '' },
  { id: 'mcap', label: 'Market cap', sortKey: 'mcap', align: 'right', width: surfaceSpacing(27.5), responsive: '' },
  { id: 'change', label: 'Change', hint: 'Price change', period: true, align: 'right', width: surfaceSpacing(25), responsive: '' },
  { id: 'ath', label: 'ATH', hint: 'All-time-high market cap', align: 'left', width: surfaceSpacing(30), responsive: '' },
  { id: 'age', label: 'Age', sortKey: 'age', align: 'right', width: surfaceSpacing(17.5), responsive: '' },
  { id: 'volume', label: 'Volume', hint: 'Volume', period: true, align: 'right', width: surfaceSpacing(25), responsive: '' },
  { id: 'traders', label: 'Traders', hint: 'Unique traders', period: true, align: 'right', width: surfaceSpacing(25), responsive: '' },
  { id: 'txns', label: 'Trades', hint: 'Trades', period: true, align: 'right', width: surfaceSpacing(25), responsive: '' },
  { id: 'star', label: 'Watchlist', align: 'center', width: surfaceSpacing(11), responsive: '' },
]);

/** From sm up the table keeps the `columnSpecs` order. */
export const tableColumnsWideQuery = '(min-width: 640px)';

/** Below sm the figures come straight after the coin and the 24h graph follows them, so a phone's first screen shows numbers. */
export const phoneColumnSpecs: readonly ColumnSpec[] = Object.freeze(
  (['coin', 'mcap', 'change', 'graph', 'ath', 'age', 'volume', 'traders', 'txns', 'star'] as const).map(id => columnSpecs.find(spec => spec.id === id)!),
);

// Loading HTML has no viewport information. Let CSS choose the graph slot
// before hydration so desktop never paints the phone order (or vice versa).
const subscribeHydration = () => () => {};
const loadingColumns: readonly ColumnSpec[] = [
  columnSpecs[0],
  { ...columnSpecs[1], responsive: 'hidden sm:table-cell' },
  phoneColumnSpecs[1],
  phoneColumnSpecs[2],
  { ...columnSpecs[1], responsive: 'sm:hidden' },
  ...columnSpecs.slice(4),
];

export function useColumnOrder(loading = false): readonly ColumnSpec[] {
  const wide = useMediaQuery(tableColumnsWideQuery, true);
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  return loading && !hydrated ? loadingColumns : wide ? columnSpecs : phoneColumnSpecs;
}

const periodWords: Record<ChangeWindow, string> = { '5m': '5 minutes', '1h': 'hour', '6h': '6 hours', '24h': '24 hours' };

/** The header a column shows for the chosen period. */
export function columnLabel(spec: ColumnSpec, period: ChangeWindow): string {
  return spec.period ? `${spec.label} ${period}` : spec.label;
}

/** The spoken suffix for the chosen period, e.g. "Volume in the last 24 hours". */
export function columnHint(spec: ColumnSpec, period: ChangeWindow): string | undefined {
  return spec.period && spec.hint ? `${spec.hint} in the last ${periodWords[period]}` : spec.hint;
}

/** Only the 24h window serves volume, traders and trades; the change sorts in every window. */
export function columnSortKey(spec: ColumnSpec, period: ChangeWindow): SortKey | undefined {
  if (spec.id === 'change') return `change${period}`;
  if (spec.id === 'volume') return period === '24h' ? 'volume24h' : undefined;
  if (spec.id === 'traders') return period === '24h' ? 'traders' : undefined;
  if (spec.id === 'txns') return period === '24h' ? 'txns' : undefined;
  return spec.sortKey;
}

const optionalColumns: readonly OptionalColumn[] = Object.freeze(['graph', 'change', 'ath', 'age', 'volume', 'traders', 'txns']);

export interface ExploreSettings {
  columns: ColumnVisibility;
  density: Density;
  view: ViewMode;
}

export const defaultSettings: ExploreSettings = Object.freeze({
  columns: Object.freeze({ graph: true, change: true, ath: true, age: true, volume: true, traders: true, txns: true }),
  density: 'default',
  view: 'table',
});

const storageKey = 'sidiora.explore.settings.v1';
const densities: readonly Density[] = ['dense', 'default', 'comfortable'];

/** Accept only well-formed stored settings; anything else falls back to the defaults field by field. */
function parseSettings(value: unknown): ExploreSettings {
  if (typeof value !== 'object' || value === null) return defaultSettings;
  const record = value as Record<string, unknown>;
  const columns = { ...defaultSettings.columns };
  if (typeof record.columns === 'object' && record.columns !== null) {
    for (const column of optionalColumns) {
      const flag = (record.columns as Record<string, unknown>)[column];
      if (typeof flag === 'boolean') columns[column] = flag;
    }
  }
  const density = densities.includes(record.density as Density) ? (record.density as Density) : defaultSettings.density;
  const view = record.view === 'grid' || record.view === 'table' ? record.view : defaultSettings.view;
  return { columns, density, view };
}

/** Per-device explore preferences (the preferences API has no fields for them yet). */
export function useExploreSettings(): [ExploreSettings, (patch: Partial<ExploreSettings>) => void] {
  const [settings, setSettings] = useState<ExploreSettings>(defaultSettings);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored) setSettings(parseSettings(JSON.parse(stored)));
    } catch {
      setSettings(defaultSettings);
    }
  }, []);
  const update = useCallback((patch: Partial<ExploreSettings>) => {
    setSettings(current => {
      const next = { ...current, ...patch, columns: { ...current.columns, ...(patch.columns ?? {}) } };
      try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* per-device convenience only */ }
      return next;
    });
  }, []);
  return [settings, update];
}

export const densityRowClass: Record<Density, string> = {
  dense: 'h-table-row',
  default: 'h-15',
  comfortable: 'h-16',
};

export interface ColumnSettingsProps {
  id: string;
  settings: ExploreSettings;
  onChange: (patch: Partial<ExploreSettings>) => void;
  onClose: () => void;
}

export function ColumnSettings({ id, settings, onChange, onClose }: ColumnSettingsProps) {
  const headingId = useId();
  const specs = columnSpecs.filter((spec): spec is ColumnSpec & { id: OptionalColumn } => (optionalColumns as readonly string[]).includes(spec.id));
  return (
    <section id={id} aria-labelledby={headingId} className="flex flex-col gap-4 rounded-md bg-surface-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <h2 id={headingId} className="text-md font-semibold text-text">Columns</h2>
          <p className="text-xs text-text-faint">Saved on this device</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Done</Button>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--sl-form-field-min-width)),1fr))] gap-2">
        {specs.map(spec => {
          const labelId = `${id}-${spec.id}-label`;
          return (
            <li key={spec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-surface-3 px-3 py-2">
              <span id={labelId} className="min-w-0 flex-1 basis-40 text-sm font-medium text-text">
                {spec.label}
                {spec.hint ? <span className="mt-1 block text-xs font-medium text-text-faint">{spec.hint}</span> : null}
              </span>
              <Toggle size="sm" checked={settings.columns[spec.id]} labelledBy={labelId} onChange={checked => onChange({ columns: { ...settings.columns, [spec.id]: checked } })} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<ViewMode>
          label="Layout"
          value={settings.view}
          onChange={view => onChange({ view })}
          className="md:hidden"
          options={[{ value: 'table', label: 'Table', ariaLabel: 'Table' }, { value: 'grid', label: 'Grid', ariaLabel: 'Grid' }]}
        />
        <SegmentedControl<Density>
          label="Row density"
          value={settings.density}
          onChange={density => onChange({ density })}
          options={[{ value: 'dense', label: 'Dense' }, { value: 'default', label: 'Default' }, { value: 'comfortable', label: 'Comfortable' }]}
        />
        <Button variant="secondary" size="sm" onClick={() => onChange({ columns: { ...defaultSettings.columns }, density: defaultSettings.density })}>Reset columns</Button>
      </div>
    </section>
  );
}
