'use client';

/**
 * Settings on the desktop interface: a 240 list of sections beside a pane filling the track.
 * Below 1024 wide only one of them shows: the list, or the open pane (its back link returns
 * to the list).
 *
 * The desktop host lays Settings out itself (the Settings root frame in the list column, the
 * open settings page in the pane column). Inside that column `SettingsSplit` draws only its
 * section list and search; its children are drawn by the host as the pane. Elsewhere it draws
 * the whole split with its children as the pane.
 */
import {
  createContext,
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';
import { useDesktopCopy } from './copy';
import { DESKTOP_VAR } from './presentation';
import { FOCUS } from './styles';

export interface SettingsSection {
  page: string;
  label: string;
  icon?: ReactNode;
}

/** Set by the desktop host around the Settings root frame (the list column). */
export const SettingsListColumnContext = createContext(false);

function SectionList(p: {
  sections: readonly SettingsSection[];
  current: string | null;
  onSelect(page: string): void;
}) {
  const copy = useDesktopCopy();
  const list = useRef<HTMLUListElement>(null);
  const [focusedPage, setFocusedPage] = useState<string | null>(null);
  const currentPage = p.sections.find((section) => section.page === p.current)?.page;
  const tabPage =
    p.sections.find((section) => section.page === focusedPage)?.page ??
    currentPage ??
    p.sections[0]?.page;
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('button[data-settings-section]') ?? []
    );
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const next =
      event.key === 'ArrowDown'
        ? items[Math.min(items.length - 1, index + 1)]
        : event.key === 'ArrowUp'
          ? items[Math.max(0, index - 1)]
          : event.key === 'Home'
            ? items[0]
            : event.key === 'End'
              ? items[items.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  return (
    <nav aria-label={copy.desktop.settingsSections} data-settings-list="">
      <ul
        ref={list}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedPage(null);
        }}
        className="flex flex-col gap-0.5"
      >
        {p.sections.map((section) => {
          const current = section.page === p.current;
          return (
            <li key={section.page}>
              <button
                type="button"
                data-settings-section={section.page}
                data-current={current ? '' : undefined}
                aria-current={current ? 'page' : undefined}
                tabIndex={section.page === tabPage ? 0 : -1}
                onFocus={() => setFocusedPage(section.page)}
                onClick={() => p.onSelect(section.page)}
                className={cn(
                  'flex min-h-row-compact w-full min-w-0 items-center gap-3 rounded-control px-3 text-start text-callout transition-colors duration-fast ease-standard',
                  current
                    ? 'bg-pax-control font-semibold text-pax-primary'
                    : 'font-medium text-pax-secondary hover:bg-pax-state-hover hover:text-pax-primary',
                  FOCUS
                )}
              >
                {section.icon ? (
                  <span
                    aria-hidden="true"
                    className="flex size-icon-lg shrink-0 items-center justify-center"
                  >
                    {section.icon}
                  </span>
                ) : null}
                <span className="min-w-0 break-words py-2">{section.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The split itself: the list column and the pane column; below 1024 one of them. */
export function SettingsSplitLayout(p: {
  list: ReactNode;
  pane: ReactNode;
  paneOpen: boolean;
}): JSX.Element {
  const style = {
    '--settings-list': DESKTOP_VAR.settingsList,
  } as CSSProperties;
  return (
    <div
      data-settings-split=""
      data-pane-open={p.paneOpen ? '' : undefined}
      className="grid min-w-0 grid-cols-1 gap-gutter-desktop lg:grid-cols-[var(--settings-list)_minmax(0,1fr)] lg:items-start"
      style={style}
    >
      <div data-settings-column="list" className={cn('min-w-0', p.paneOpen && 'hidden lg:block')}>
        {p.list}
      </div>
      <div data-settings-column="pane" className={cn('min-w-0', !p.paneOpen && 'hidden lg:block')}>
        {p.pane}
      </div>
    </div>
  );
}

export function SettingsSplit(p: {
  sections: readonly SettingsSection[];
  current: string | null;
  onSelect(page: string): void;
  search?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const inHost = useContext(SettingsListColumnContext);
  const list = (
    <div data-settings-nav="" className="flex min-w-0 flex-col gap-3">
      {p.search ? <div data-settings-search="">{p.search}</div> : null}
      <SectionList sections={p.sections} current={p.current} onSelect={p.onSelect} />
    </div>
  );
  if (inHost) return list;
  return <SettingsSplitLayout list={list} pane={p.children} paneOpen={p.current !== null} />;
}
