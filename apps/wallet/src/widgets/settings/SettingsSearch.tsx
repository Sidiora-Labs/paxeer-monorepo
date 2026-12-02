'use client';

/** The search state of the Settings root: results over the index, or the no-results state. */
import { ListRow } from '@/components/ui';
import { SettingsGroup } from './SettingsGroup';
import { TYPE } from '@/components/ui/kit-styles';
import type { CustodyMode } from '@/domains/shell';
import { searchSettings, type SettingsIndexEntry } from './settingsIndex';
import { SettingsGlyph } from './settingsIcons';

export interface SettingsSearchProps {
  query: string;
  mode: CustodyMode | null;
  developerMode?: boolean;
  hasPage(slug: string): boolean;
  /** The no-results sentence; `{query}` is replaced by the query. */
  noResultsTitle: string;
  labels?: { results: string; one: string; many: string };
  onSelect(entry: SettingsIndexEntry): void;
}

const ENGLISH = { results: 'Search results', one: '1 result', many: '{count} results' };

export function SettingsSearch({
  query,
  mode,
  developerMode = false,
  hasPage,
  noResultsTitle,
  labels = ENGLISH,
  onSelect,
}: SettingsSearchProps) {
  const results = searchSettings(query, { mode, developerMode, hasPage });
  if (results.length === 0) {
    // The region's empty state: one muted sentence inside its card (K-20).
    return (
      <div data-settings-search="empty" className="px-4 pt-4">
        <div className="rounded-card bg-pax-card p-4">
          <p role="status" className={`break-words text-pax-subtle ${TYPE.rowSub}`}>
            {noResultsTitle.includes('{query}')
              ? noResultsTitle.replace('{query}', query)
              : `${noResultsTitle} \u201c${query}\u201d.`}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div data-settings-search="results" className="px-4 pt-4">
      <p role="status" className="sr-only">
        {results.length === 1 ? labels.one : labels.many.replace('{count}', String(results.length))}
      </p>
      <SettingsGroup role="list" label={labels.results}>
        {results.map((entry) => (
          <div role="listitem" key={entry.id} data-result={entry.id}>
            <ListRow
              size={72}
              title={entry.title}
              sub={entry.parent}
              icon={<SettingsGlyph name={entry.icon} />}
              onClick={() => onSelect(entry)}
            />
          </div>
        ))}
      </SettingsGroup>
    </div>
  );
}

/** Scrolls a row into view and highlights it for 1200 ms (after the page push settles). */
export function highlightSettingsRow(row: string, delay = 450): void {
  window.setTimeout(() => {
    const holder = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-settings-row="${row}"]`)
    ).at(-1);
    if (!holder) return;
    const element = holder.querySelector<HTMLElement>('[data-ui="list-row"]') ?? holder;
    element.scrollIntoView?.({ block: 'center' });
    element.setAttribute('data-highlight', '');
    element.style.backgroundColor = 'var(--color-surface-control)';
    window.setTimeout(() => {
      element.removeAttribute('data-highlight');
      element.style.backgroundColor = '';
    }, 1200);
  }, delay);
}
