'use client';

/**
 * The page region of the desktop interface (inside `main`): the frames of the current tab stack
 * and of the sheets presented as pages, all mounted, one shown — or, for Settings, the list and
 * the open pane side by side. Every page gets a heading row: a back link where there is a page
 * to go back to, the h1 (the pane's h2), the view's header actions and search.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { HeaderConfig } from '../context';
import { KitIconButton, KitSearchField } from '../kit';
import type { ShellFrame } from '../navigator';
import { useShellChrome, useShellCore } from '../useShell';
import { fill, routeTitle, useDesktopCopy } from './copy';
import { canRestoreDesktopFocus, DesktopFrame } from './DesktopFrame';
import { PageGrid } from './PageGrid';
import {
  headingId,
  isDesktopPageReturn,
  isDesktopTabChange,
  pageKey,
  type DesktopScene,
  type PageFrameEntry,
} from './presentation';
import { SettingsListColumnContext, SettingsSplitLayout } from './SettingsSplit';
import { PAGE_ENTER, PAGE_HEADING, PAGE_MOTION_CSS, PANE_HEADING, TEXT_BUTTON } from './styles';
import { useDesktopReducedMotion } from './useDesktopScene';

interface BackLink {
  label: string;
  onPress(): void;
  /** Shown only below the settings split width. */
  narrowOnly?: boolean;
  /**
   * With `narrowOnly`: at the split width the link keeps its place without being drawn or reached
   * (the list column has a back link of the same height), so the pane title shares the list title's line.
   */
  holdPlace?: boolean;
}

function HeadingRow(p: {
  frame: ShellFrame;
  level: 1 | 2;
  title: string;
  hidden: boolean;
  header: HeaderConfig | undefined;
  back: BackLink | null;
}): JSX.Element | null {
  const { header } = p;
  if (header?.hidden) return null;
  const Heading = p.level === 1 ? 'h1' : 'h2';
  // A page whose heading is hidden (home, token) gets no row for its phone header's actions:
  // the view shows those controls in its own content on the desktop.
  const trailing = p.hidden ? undefined : header?.trailing;
  return (
    <div
      data-page-heading={p.level}
      className={`flex min-w-0 flex-col gap-2 ${p.hidden && !p.back && !trailing && !header?.search ? '' : 'mb-6'}`}
    >
      {p.back ? (
        <button
          type="button"
          data-page-back=""
          disabled={(header as { backDisabled?: boolean } | undefined)?.backDisabled === true}
          onClick={() => {
            if (header?.onBack?.() === true) return;
            p.back?.onPress();
          }}
          className={`-ms-2 self-start disabled:text-pax-disabled ${TEXT_BUTTON} ${p.back.narrowOnly ? (p.back.holdPlace ? 'lg:invisible' : 'lg:hidden') : ''}`}
        >
          <ChevronLeft aria-hidden="true" className="size-icon-18 shrink-0" />
          <span>{p.back.label}</span>
        </button>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <Heading
          id={headingId(p.frame)}
          tabIndex={-1}
          // A focus target, not a control: the global keyboard ring stays off it.
          data-ui=""
          className={
            p.hidden
              ? 'sr-only outline-none'
              : `flex-1 ${p.level === 2 ? PANE_HEADING : PAGE_HEADING}`
          }
        >
          {p.title}
        </Heading>
        {Array.isArray(trailing) ? (
          <div data-page-actions="" className="ms-auto flex shrink-0 items-center gap-2">
            {trailing.map((action) => (
              <KitIconButton
                key={action.label}
                icon={action.icon}
                label={action.label}
                onPress={action.onPress}
                disabled={action.disabled}
              />
            ))}
          </div>
        ) : trailing ? (
          <div data-page-actions="" className="ms-auto flex shrink-0 items-center gap-2">
            {trailing as ReactNode}
          </div>
        ) : null}
      </div>
      {header?.search ? (
        <div data-page-search="" className="mt-2 max-w-full">
          <KitSearchField
            variant="sheet"
            value={header.search.value}
            placeholder={header.search.placeholder}
            onChange={header.search.onChange}
            onFocusChange={header.search.onFocusChange}
          />
        </div>
      ) : null}
    </div>
  );
}

export function DesktopPageRegion({ scene }: { scene: DesktopScene }): JSX.Element {
  const core = useShellCore();
  const chrome = useShellChrome();
  const copy = useDesktopCopy();
  const { page } = scene;
  const titleOf = (frame: ShellFrame) =>
    chrome.headers[frame.id]?.title || routeTitle(frame.route, copy);

  const key = pageKey(scene);
  const region = useRef<HTMLDivElement>(null);
  const previous = useRef(scene);
  const visits = useRef(new Map<string, { top: number; focus: HTMLElement | null }>());
  const activeKey = useRef(key);
  const reduce = useDesktopReducedMotion();

  useEffect(() => {
    const saveScroll = () => {
      if (!previous.current.pageInteractive) return;
      const visit = visits.current.get(activeKey.current);
      if (visit) visit.top = window.scrollY;
    };
    const saveFocus = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !region.current?.contains(target)) return;
      const control = target.closest<HTMLElement>(
        'button, a[href], input, textarea, select, [tabindex="0"]'
      );
      const visit = visits.current.get(activeKey.current);
      if (visit && control) {
        visit.focus = control;
        visit.top = window.scrollY;
      }
    };
    window.addEventListener('scroll', saveScroll, { passive: true });
    document.addEventListener('focusin', saveFocus, true);
    document.addEventListener('click', saveFocus, true);
    return () => {
      window.removeEventListener('scroll', saveScroll);
      document.removeEventListener('focusin', saveFocus, true);
      document.removeEventListener('click', saveFocus, true);
    };
  }, []);

  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = scene;
    activeKey.current = key;
    if (!visits.current.has(key)) visits.current.set(key, { top: window.scrollY, focus: null });
    if (reduce) region.current?.classList.remove(PAGE_ENTER);
    if (pageKey(old) === key) return;

    const returning = isDesktopPageReturn(old, scene);
    const visit = visits.current.get(key)!;
    const top = returning ? visit.top : 0;
    window.scrollTo({ top, behavior: 'instant' });
    visit.top = top;
    if (!reduce && !isDesktopTabChange(old, scene) && region.current) {
      region.current.classList.remove(PAGE_ENTER);
      void region.current.offsetWidth;
      region.current.classList.add(PAGE_ENTER);
    } else {
      region.current?.classList.remove(PAGE_ENTER);
    }
    if (!scene.pageInteractive) return;
    const target = page.settings?.pane ?? page.frame;
    const saved = returning ? visit.focus : null;
    const focus = () => {
      const element = canRestoreDesktopFocus(saved)
        ? saved
        : document.getElementById(headingId(target));
      element?.focus({ preventScroll: true });
    };
    if (reduce) focus();
    else {
      const handle = requestAnimationFrame(focus);
      return () => cancelAnimationFrame(handle);
    }
  }, [key, scene, page, reduce]);

  const pageBack = (entry: PageFrameEntry): BackLink | null => {
    if (entry.frame.id !== page.frame.id || !page.back) return null;
    const { to, action } = page.back;
    return {
      label: fill(copy.desktop.backTo, { page: to ? titleOf(to) : copy.common.back }),
      onPress: () => (action === 'pop' ? core.pop() : core.closeSheet()),
    };
  };

  const pageFrame = (entry: PageFrameEntry, attrs?: Record<string, string | undefined>) => (
    <DesktopFrame
      key={entry.frame.id}
      frame={entry.frame}
      kind={entry.kind}
      isTop={entry.isTop}
      sheetId={entry.sheetId}
      shown={entry.shown}
      attrs={{ 'data-shell-page': entry.frame.route.name, ...attrs }}
      before={
        entry.shown ? (
          <HeadingRow
            frame={entry.frame}
            level={1}
            title={titleOf(entry.frame)}
            hidden={page.headingHidden}
            header={chrome.headers[entry.frame.id]}
            back={pageBack(entry)}
          />
        ) : null
      }
    />
  );

  const tabEntries = scene.pageFrames.filter((e) => e.sheetId === null);
  const shownSheet = scene.pageFrames.filter(
    (e) => e.sheetId !== null && e.sheetId === page.sheetId
  );
  const lowerSheets = scene.pageFrames.filter(
    (e) => e.sheetId !== null && e.sheetId !== page.sheetId
  );
  const settings = page.settings;

  let sheetPart: ReactNode = null;
  if (settings) {
    const panes = shownSheet.filter((e) => e.role === 'pane');
    const root = shownSheet.find((e) => e.role === 'settings');
    const rootHasBack = root ? pageBack(root) !== null : false;
    const paneFrames = panes.map((entry, index) => {
      const parent = index > 0 ? panes[index - 1].frame : null;
      const deep = settings.paneDepth > 1 && entry.shown && parent;
      const back: BackLink = deep
        ? { label: fill(copy.desktop.backTo, { page: titleOf(parent) }), onPress: () => core.pop() }
        : {
            label: fill(copy.desktop.backTo, { page: titleOf(settings.root) }),
            onPress: () => core.pop(),
            narrowOnly: true,
            holdPlace: rootHasBack,
          };
      return (
        <DesktopFrame
          key={entry.frame.id}
          frame={entry.frame}
          kind={entry.kind}
          isTop={entry.isTop}
          sheetId={entry.sheetId}
          shown={entry.shown}
          attrs={{
            'data-shell-pane': entry.frame.route.name,
            'data-shell-sheet': entry.frame.route.name,
          }}
          before={
            entry.shown ? (
              <HeadingRow
                frame={entry.frame}
                level={2}
                title={titleOf(entry.frame)}
                hidden={false}
                header={chrome.headers[entry.frame.id]}
                back={back}
              />
            ) : null
          }
        />
      );
    });
    sheetPart = (
      <SettingsSplitLayout
        paneOpen={settings.pane !== null}
        list={
          root ? (
            <SettingsListColumnContext.Provider value>
              {pageFrame(root, {
                'data-shell-sheet': root.frame.route.name,
                'data-settings-root': '',
              })}
            </SettingsListColumnContext.Provider>
          ) : null
        }
        pane={
          <>
            {paneFrames}
            {settings.pane === null ? (
              <p
                data-settings-empty=""
                className="hidden rounded-card bg-pax-container p-6 text-subhead text-pax-secondary lg:block"
              >
                {copy.desktop.chooseSection}
              </p>
            ) : null}
          </>
        }
      />
    );
  } else if (shownSheet.length) {
    sheetPart = (
      <div data-shell-sheet-pages="">
        {shownSheet.map((entry) =>
          pageFrame(entry, { 'data-shell-sheet': entry.frame.route.name })
        )}
      </div>
    );
  }

  return (
    <PageGrid layout={page.layout} width={page.width}>
      <style>{PAGE_MOTION_CSS}</style>
      <div ref={region} data-desktop-page-region="" className="min-w-0">
        <div data-shell-tabs="" hidden={page.origin === 'sheet'}>
          {tabEntries.map((entry) => pageFrame(entry))}
        </div>
        {sheetPart}
        {lowerSheets.length ? (
          <div data-shell-covered="" hidden>
            {lowerSheets.map((entry) =>
              pageFrame(entry, { 'data-shell-sheet': entry.frame.route.name })
            )}
          </div>
        ) : null}
      </div>
    </PageGrid>
  );
}
