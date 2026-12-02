/**
 * How the desktop interface presents a shell location. Pure: the location the navigator
 * keeps (tab stacks, page sheets, page frames, one overlay id) is mapped onto what the
 * desktop shows — one page in the page grid (a tab page, a pushed page, a sheet presented
 * as a page, or the Settings list with its pane), at most one dialog or alertdialog with
 * its own pages, at most one anchored popover, and the shell's discard prompt. There is
 * no route, URL key or history rule of its own here: the location is the only source.
 */
import type { RefObject } from 'react';
import type { DesktopForm, DesktopLayout, ShellRoute, ShellRouteName } from '@/domains/shell';
import type { FrameKind } from '../context';
import type { ShellFrame, ShellLocation } from '../navigator';
import type { DesktopWidth } from '../registerShellRoute';

/** A route's desktop presentation (its page included): `desktopPresentation` of the registry. */
export interface RoutePresentation {
  layout: DesktopLayout;
  form: DesktopForm;
  width?: DesktopWidth;
}
export type PresentationOf = (route: ShellRoute) => RoutePresentation;

/** Overlay id of the shell's own discard prompt (`DISCARD_OVERLAY` of the provider). */
export const DISCARD_OVERLAY_ID = 'discard';

/** Measures of the desktop frame (CSS px at 100 % text); the token file carries them as layout tokens. */
export const DESKTOP_MEASURE = {
  /** Popover width. */
  popover: 320,
  /** Default dialog and alertdialog width. */
  dialog: 420,
  /** Default form column. */
  form: 480,
} as const;

/**
 * The same measures as layout tokens of the token file (desktop set), for the frame's inline
 * grid templates and widths. Nothing here is a raw length: each entry names a token.
 */
export const DESKTOP_VAR = {
  gridMax: 'var(--size-grid-max)',
  gutter: 'var(--space-gutter-desktop)',
  header: 'var(--size-desktop-header)',
  side: { 396: 'var(--size-side-column)', 480: 'var(--size-form)' },
  form: { 420: 'var(--size-form-narrow)', 480: 'var(--size-form)', 512: 'var(--size-dialog-512)' },
  prose: 'var(--size-prose)',
  measure: 'var(--size-measure)',
  settingsList: 'var(--size-settings-list)',
  settingsPane: 'var(--size-settings-pane)',
  toast: 'var(--size-toast)',
  zHeader: 'var(--z-header)',
  zToast: 'var(--z-toast)',
} as const;

/** Routes whose wide page has its own hero (the total, the price): their h1 is visually hidden. */
export const HERO_ROUTES: readonly ShellRouteName[] = ['portfolio', 'token-detail'];

/** One frame in the page region (kept mounted; only the shown one is visible). */
export interface PageFrameEntry {
  frame: ShellFrame;
  kind: FrameKind;
  /** The sheet this frame belongs to (its first frame id), or null on a tab stack. */
  sheetId: string | null;
  /** Top of its own stack or sheet (the phone's `isTop`). */
  isTop: boolean;
  /** Drawn: the page itself, or the Settings root / pane of the shown Settings page. */
  shown: boolean;
  /** `page` = a whole page; `settings` = the Settings root (list side); `pane` = a Settings pane. */
  role: 'page' | 'settings' | 'pane';
}

export interface DesktopPage {
  /** The frame presented as the page (the Settings root while a pane is open). */
  frame: ShellFrame;
  origin: 'tab' | 'sheet';
  sheetId: string | null;
  layout: DesktopLayout;
  /** Column width of a `form` page. */
  width: DesktopWidth;
  /** Where the page's back link leads, or null (a tab root has none). */
  back: { to: ShellFrame | null; action: 'pop' | 'close-sheet' } | null;
  /** Present when the page is the Settings list with a pane. */
  settings: { root: ShellFrame; pane: ShellFrame | null; paneDepth: number } | null;
  /** The h1 is visually hidden (wide page with its own hero). */
  headingHidden: boolean;
}

export interface DesktopModal {
  form: 'dialog' | 'alertdialog';
  /** The dialog's pages, bottom first; the last one is shown. */
  frames: readonly ShellFrame[];
  frame: ShellFrame;
  kind: FrameKind;
  sheetId: string;
  width: DesktopWidth;
  /** The dialog has a page below the shown one: its back control pops. */
  canGoBack: boolean;
  /** Closing the dialog closes its whole sheet (it starts at the sheet's root); else it pops. */
  close: 'close-sheet' | 'pop';
  /** A popover-form route shown as a dialog because no anchor is mounted for it. */
  fromPopover: boolean;
}

export interface DesktopPopover {
  frame: ShellFrame;
  kind: FrameKind;
  sheetId: string;
  /** The anchor registered for this route name. */
  anchor: ShellRouteName;
  close: 'close-sheet' | 'pop';
}

export interface DesktopScene {
  page: DesktopPage;
  /** Every frame of the page region, in mount order. */
  pageFrames: readonly PageFrameEntry[];
  modal: DesktopModal | null;
  popover: DesktopPopover | null;
  /** The shell's discard prompt is open. */
  discard: boolean;
  /** A view's own overlay id (drawn by the view), or null. */
  overlay: string | null;
  /** True when the page links of the header stay usable (no modal above the page). */
  pageInteractive: boolean;
}

export interface PresentOptions {
  /** Route names that have a mounted popover anchor (the account control, a list header). */
  anchors?: ReadonlySet<ShellRouteName>;
  anchorOf?: (route: ShellRouteName) => RefObject<HTMLElement | null> | null;
}

function pageOf(route: ShellRoute): string | undefined {
  return 'page' in route ? route.page : undefined;
}

function isPageLevel(form: DesktopForm): boolean {
  return form === 'page' || form === 'pane';
}

function isModal(form: DesktopForm): form is 'dialog' | 'alertdialog' {
  return form === 'dialog' || form === 'alertdialog';
}

interface Placed {
  frame: ShellFrame;
  sheet: number;
  index: number;
  form: DesktopForm;
  pres: RoutePresentation;
}

/** The Settings root (or a pane route's root) below `index` in the same sheet. */
function paneRoot(sheet: readonly ShellFrame[], index: number): number {
  const name = sheet[index].route.name;
  for (let i = index; i >= 0; i -= 1) {
    const route = sheet[i].route;
    if (route.name === name && pageOf(route) === undefined) return i;
  }
  for (let i = index; i >= 0; i -= 1) {
    if (sheet[i].route.name === 'settings' && pageOf(sheet[i].route) === undefined) return i;
  }
  return -1;
}

/** The desktop scene of a location. */
export function presentLocation(
  loc: ShellLocation,
  presentationOf: PresentationOf,
  opts: PresentOptions = {}
): DesktopScene {
  const anchors = opts.anchors ?? new Set<ShellRouteName>();
  const hasAnchor = (name: ShellRouteName) =>
    anchors.has(name) && (!opts.anchorOf || opts.anchorOf(name)?.current?.isConnected === true);
  const stack = loc.stacks[loc.tab];
  const sheets = loc.sheets;

  // The page sheet: the highest sheet holding a frame presented as a page or pane.
  let pageSheet = -1;
  let pageIndex = -1;
  for (let s = sheets.length - 1; s >= 0 && pageSheet < 0; s -= 1) {
    for (let i = sheets[s].length - 1; i >= 0; i -= 1) {
      if (isPageLevel(presentationOf(sheets[s][i].route).form)) {
        pageSheet = s;
        pageIndex = i;
        break;
      }
    }
  }

  // ── the page region ────────────────────────────────────────────────────────
  const pageFrames: PageFrameEntry[] = [];
  stack.forEach((frame, index) => {
    pageFrames.push({
      frame,
      kind: index === 0 ? 'tab-root' : 'pushed',
      sheetId: null,
      isTop: index === stack.length - 1,
      shown: pageSheet < 0 && index === stack.length - 1,
      role: 'page',
    });
  });

  let page: DesktopPage;
  if (pageSheet < 0) {
    const frame = stack[stack.length - 1];
    const pres = presentationOf(frame.route);
    page = {
      frame,
      origin: 'tab',
      sheetId: null,
      layout: pres.layout,
      width: pres.width ?? DESKTOP_MEASURE.form,
      back: stack.length > 1 ? { to: stack[stack.length - 2], action: 'pop' } : null,
      settings: null,
      headingHidden: pres.layout === 'wide' && HERO_ROUTES.includes(frame.route.name),
    };
  } else {
    const sheet = sheets[pageSheet];
    const top = sheet[pageIndex];
    const topPres = presentationOf(top.route);
    const sheetId = sheet[0].id;
    let settings: DesktopPage['settings'] = null;
    let frame = top;
    if (
      topPres.form === 'pane' ||
      (top.route.name === 'settings' && pageOf(top.route) === undefined)
    ) {
      const rootIndex = topPres.form === 'pane' ? paneRoot(sheet, pageIndex) : pageIndex;
      if (rootIndex >= 0) {
        frame = sheet[rootIndex];
        const pane = topPres.form === 'pane' ? top : null;
        let paneDepth = 0;
        if (pane) {
          for (let i = rootIndex + 1; i <= pageIndex; i += 1) {
            if (presentationOf(sheet[i].route).form === 'pane') paneDepth += 1;
          }
        }
        settings = { root: frame, pane, paneDepth };
      }
    }
    const pres = presentationOf(frame.route);
    // Page frames of every sheet up to the page sheet stay mounted (hidden unless shown).
    for (let s = 0; s <= pageSheet; s += 1) {
      const each = sheets[s];
      each.forEach((f, index) => {
        const form = presentationOf(f.route).form;
        if (!isPageLevel(form)) return;
        const inShown = s === pageSheet;
        const isSettingsRoot = inShown && settings !== null && f.id === settings.root.id;
        const isPane = inShown && settings?.pane?.id === f.id;
        pageFrames.push({
          frame: f,
          kind: index === 0 ? 'sheet-root' : 'sheet-page',
          sheetId: each[0].id,
          isTop: index === each.length - 1,
          shown: isSettingsRoot || isPane || (inShown && settings === null && f.id === top.id),
          role: isSettingsRoot ? 'settings' : form === 'pane' ? 'pane' : 'page',
        });
      });
    }
    // The page's back link: the previous page frame of the sheet, else the page under the sheet.
    let back: DesktopPage['back'];
    let previous: ShellFrame | null = null;
    const backFrom = settings ? sheet.indexOf(settings.root) : pageIndex;
    for (let i = backFrom - 1; i >= 0; i -= 1) {
      if (isPageLevel(presentationOf(sheet[i].route).form)) {
        previous = sheet[i];
        break;
      }
    }
    if (previous && !settings) back = { to: previous, action: 'pop' };
    else {
      let below = stack[stack.length - 1];
      for (let s = pageSheet - 1; s >= 0; s -= 1) {
        const lower = [...sheets[s]]
          .reverse()
          .find((f) => isPageLevel(presentationOf(f.route).form));
        if (lower) {
          below = lower;
          break;
        }
      }
      back = { to: below, action: 'close-sheet' };
    }
    page = {
      frame,
      origin: 'sheet',
      sheetId,
      layout: settings ? 'wide' : pres.layout,
      width: (settings ? undefined : topPres.width) ?? pres.width ?? DESKTOP_MEASURE.form,
      back,
      settings,
      headingHidden: false,
    };
  }

  // ── layers above the page ─────────────────────────────────────────────────
  const candidates: Placed[] = [];
  const firstSheet = pageSheet < 0 ? 0 : pageSheet;
  for (let s = firstSheet; s < sheets.length; s += 1) {
    const start = s === pageSheet ? pageIndex + 1 : 0;
    for (let i = start; i < sheets[s].length; i += 1) {
      const frame = sheets[s][i];
      const pres = presentationOf(frame.route);
      candidates.push({ frame, sheet: s, index: i, form: pres.form, pres });
    }
  }
  // Below a page sheet, only that sheet's own frames above the page count; lower sheets are covered.

  let popover: DesktopPopover | null = null;
  let modal: DesktopModal | null = null;
  let cursor = candidates.length - 1;

  const closeOf = (placed: Placed, firstIndex: number): 'close-sheet' | 'pop' => {
    const sheet = sheets[placed.sheet];
    // Everything below the group in its sheet is a popover host (not shown under a dialog).
    for (let i = 0; i < firstIndex; i += 1) {
      if (presentationOf(sheet[i].route).form !== 'popover') return 'pop';
    }
    return 'close-sheet';
  };

  const top = candidates[cursor];
  if (top && top.form === 'popover' && hasAnchor(top.frame.route.name)) {
    const sheet = sheets[top.sheet];
    popover = {
      frame: top.frame,
      kind: top.index === 0 ? 'sheet-root' : 'sheet-page',
      sheetId: sheet[0].id,
      anchor: top.frame.route.name,
      close: top.index === 0 ? 'close-sheet' : 'pop',
    };
    cursor -= 1;
  }

  // The top-most modal (a popover without an anchor counts as a dialog).
  while (cursor >= 0) {
    const placed = candidates[cursor];
    const asDialog =
      placed.form === 'popover' && (placed === top || !hasAnchor(placed.frame.route.name));
    if (isModal(placed.form) || (asDialog && placed === top && popover === null)) {
      const sheet = sheets[placed.sheet];
      const name = placed.frame.route.name;
      let first = placed.index;
      while (first - 1 >= 0) {
        const below = sheet[first - 1];
        if (below.route.name !== name) break;
        if (pageSheet === placed.sheet && first - 1 <= pageIndex) break;
        const form = presentationOf(below.route).form;
        if (!(isModal(form) || form === placed.form)) break;
        first -= 1;
      }
      const frames = sheet.slice(first, placed.index + 1);
      const form: 'dialog' | 'alertdialog' = isModal(placed.form) ? placed.form : 'dialog';
      const width =
        placed.pres.width ?? presentationOf(frames[0].route).width ?? DESKTOP_MEASURE.dialog;
      modal = {
        form,
        frames,
        frame: placed.frame,
        kind: placed.index === 0 ? 'sheet-root' : 'sheet-page',
        sheetId: sheet[0].id,
        width,
        canGoBack: frames.length > 1,
        close: placed.sheet === pageSheet ? 'pop' : closeOf(placed, first),
        fromPopover: placed.form === 'popover',
      };
      break;
    }
    cursor -= 1;
  }

  const discard = loc.overlay === DISCARD_OVERLAY_ID;
  return {
    page,
    pageFrames,
    modal,
    popover,
    discard,
    overlay: discard ? null : loc.overlay,
    pageInteractive: modal === null && !discard,
  };
}

/** The h1 id of a frame (the phone uses the same id for its title). */
export function headingId(frame: ShellFrame): string {
  return `shell-title-${frame.id}`;
}

/** The key that changes when another page or Settings pane is shown. */
export function pageKey(scene: DesktopScene): string {
  const pane = scene.page.settings?.pane;
  return pane ? `${scene.page.frame.id}/${pane.id}` : scene.page.frame.id;
}

export function isDesktopPageReturn(previous: DesktopScene, next: DesktopScene): boolean {
  const target = next.page.settings?.pane ?? next.page.frame;
  const source = previous.page.settings?.pane ?? previous.page.frame;
  return (
    target.id !== source.id && previous.pageFrames.some((entry) => entry.frame.id === target.id)
  );
}

export function isDesktopTabChange(previous: DesktopScene, next: DesktopScene): boolean {
  return previous.pageFrames[0]?.frame.id !== next.pageFrames[0]?.frame.id;
}
