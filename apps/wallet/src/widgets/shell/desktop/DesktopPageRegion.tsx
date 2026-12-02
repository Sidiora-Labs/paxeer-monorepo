'use client';

/**
 * The page region of the desktop interface (inside `main`): the frames of the current tab stack
 * and of the sheets presented as pages, all mounted, one shown — or, for Settings, the list and
 * the open pane side by side. Every page gets a heading row: a back link where there is a page
 * to go back to, the h1 (the pane's h2), the view's header actions and search.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { HeaderConfig } from '../context';
import { KitIconButton, KitSearchField } from '../kit';
import type { ShellFrame } from '../navigator';
import { useShellChrome, useShellCore } from '../useShell';
import { fill, routeTitle, useDesktopCopy } from './copy';
import { DesktopFrame } from './DesktopFrame';
import { PageGrid } from './PageGrid';
import { headingId, pageKey, type DesktopScene, type PageFrameEntry } from './presentation';
import { SettingsListColumnContext, SettingsSplitLayout } from './SettingsSplit';
import { PAGE_HEADING, TEXT_BUTTON } from './styles';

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
          // A settings pane's h2 takes the page title role, the same as the list column's "Settings".
          className={p.hidden ? 'sr-only' : `flex-1 ${PAGE_HEADING}`}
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

  // Another page: back to the top of the window and the focus on its heading (not on first paint).
  const key = pageKey(scene);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (scene.modal || scene.discard) return;
    window.scrollTo({ top: 0 });
    const target = page.settings?.pane ?? page.frame;
    const handle = requestAnimationFrame(() =>
      document.getElementById(headingId(target))?.focus({ preventScroll: true })
    );
    return () => cancelAnimationFrame(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per shown page
  }, [key]);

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
    </PageGrid>
  );
}
