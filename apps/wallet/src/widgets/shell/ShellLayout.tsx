'use client';

/**
 * The phone shell: the column, the active tab stack, the floating tab bar, the sheet host and
 * the dirty-sheet prompt. The page behind a sheet stays in place under the sheet's scrim (no
 * scaling, no rounding) and takes no input. Publishes the shell CSS variables, the toast
 * position and the document title, and moves focus on a page change.
 */
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { hasEditableFocus, keyboardViewportInset } from '@/domains/shell/keyboard';
import { BottomNav } from '@/components/nav/BottomNav';
import type { ShellHeaderAccount } from '@/components/nav/ShellHeader';
import { DISCARD_OVERLAY } from './ShellProvider';
import { CHROME, KitDiscardSheet, TAB_BAR_TOP, TAB_CLEARANCE, WhatsNewModal } from './kit';
import { PageSheetHost } from './PageSheetHost';
import { stackDefaultHeader, stackPageTitle, TabStackView } from './TabStackView';
import { topFrame } from './navigator';
import { PHONE_WORDING } from './phoneWording';
import { useKeyboardInset } from './useKeyboardInset';
import { useShellChrome, useShellCore } from './useShell';

/** The product name the document title ends with. */
export const DOCUMENT_TITLE_SUFFIX = PHONE_WORDING.product;

export function documentTitle(page: string | undefined): string {
  return page && page !== DOCUMENT_TITLE_SUFFIX
    ? `${page} · ${DOCUMENT_TITLE_SUFFIX}`
    : DOCUMENT_TITLE_SUFFIX;
}

/** Where a toast stands above the bottom edge, from the state of the chrome. */
export function toastBottom(state: {
  keyboardOpen: boolean;
  inSheet: boolean;
  tabBarShown: boolean;
  pinnedPx: number;
}): string {
  if (state.keyboardOpen) return `calc(var(--shell-keyboard-inset, 0px) + ${CHROME.gap})`;
  const base = state.inSheet || !state.tabBarShown ? CHROME.safeBottom : TAB_BAR_TOP;
  if (state.pinnedPx > 0)
    return `calc(${base} + ${CHROME.gutter} + ${state.pinnedPx}px + ${CHROME.gutter})`;
  return state.inSheet || !state.tabBarShown
    ? `calc(${CHROME.safeBottom} + ${CHROME.gutter})`
    : TAB_CLEARANCE;
}

export function ShellLayout({ account }: { account: ShellHeaderAccount }) {
  const core = useShellCore();
  const chrome = useShellChrome();
  const { location } = core;
  const sheetsOpen = location.sheets.length > 0;
  const top = topFrame(location);
  const stack = location.stacks[location.tab];
  const keyboard = useKeyboardInset();

  // The page below an open sheet stays where it is and takes no input.
  const behindRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = behindRef.current;
    if (!el) return;
    if (sheetsOpen) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [sheetsOpen]);

  // Escape: top overlay, then the top sheet frame, then the sheet (never a tab page).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || core.holds.length > 0) return;
      if (location.overlay === null && location.sheets.length === 0) return;
      event.preventDefault();
      core.pop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [core, location.overlay, location.sheets.length]);

  const focusedByFrame = useRef(new Map<string, HTMLElement>());
  const previousTop = useRef<string | null>(null);
  useLayoutEffect(() => {
    const remember = (event: FocusEvent) => {
      const element = event.target;
      if (!(element instanceof HTMLElement)) return;
      const id = element.closest<HTMLElement>('[data-frame-id]')?.dataset.frameId;
      if (id) focusedByFrame.current.set(id, element);
    };
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, []);
  useLayoutEffect(() => {
    if (previousTop.current === top.id) return;
    previousTop.current = top.id;
    const focus = () => {
      const frame = document.querySelector(`[data-frame-id="${top.id}"]`);
      const remembered = focusedByFrame.current.get(top.id);
      if (remembered?.isConnected && !remembered.closest('[inert], [hidden]')) {
        remembered.focus({ preventScroll: true });
        return;
      }
      const preferred = frame?.querySelector<HTMLElement>('[data-autofocus]');
      const heading =
        document.getElementById(`shell-title-${top.id}`) ?? frame?.querySelector<HTMLElement>('h1');
      (preferred ?? heading)?.focus({ preventScroll: true });
    };
    if (typeof requestAnimationFrame === 'function') {
      const handle = requestAnimationFrame(focus);
      return () => cancelAnimationFrame(handle);
    }
    focus();
  }, [top.id]);

  // Document title: "<Page> · Wallet"; a tab root without a title takes its tab label.
  const topHeader =
    chrome.headers[top.id] ??
    (sheetsOpen ? undefined : stackDefaultHeader(location.tab, stack.length === 1));
  const pageTitle = stackPageTitle(location.tab, !sheetsOpen && stack.length === 1, topHeader);
  useEffect(() => {
    document.title = documentTitle(pageTitle);
  }, [pageTitle]);

  const pinnedTop = chrome.pinned[top.id] ?? 0;
  const tabBarShown = !sheetsOpen && !chrome.tabBarHidden;
  const viewport = typeof window === 'undefined' ? null : window.visualViewport;
  const keyboardOpen =
    chrome.keyboardOpen ||
    (keyboard > 0 &&
      viewport !== null &&
      keyboardViewportInset(
        window.innerHeight,
        viewport,
        hasEditableFocus(document.activeElement)
      ) > 0);

  // Toasts stand above whatever holds the bottom of the screen (kit toaster reads the variable).
  const toastAt = toastBottom({
    keyboardOpen,
    inSheet: sheetsOpen,
    tabBarShown,
    pinnedPx: pinnedTop,
  });
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--shell-toast-bottom', toastAt);
  }, [toastAt]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty('--shell-toast-bottom');
    },
    []
  );

  const frameHeader = `calc(${CHROME.barTop} + ${CHROME.row})`;
  const rootStyle = {
    '--shell-tabbar-h': TAB_BAR_TOP,
    '--shell-header-h': sheetsOpen
      ? `calc(${CHROME.grabberTop} + ${CHROME.grabberHeight} + ${CHROME.row})`
      : frameHeader,
    '--shell-frame-header-h': frameHeader,
    '--shell-pinned-top': pinnedTop
      ? `calc(100dvh - ${tabBarShown ? TAB_BAR_TOP : CHROME.safeBottom} - ${CHROME.gutter} - ${pinnedTop}px)`
      : 'auto',
    minHeight: '100dvh',
    backgroundColor: 'var(--color-surface-page)',
  } as CSSProperties;

  return (
    <div
      data-shell-root=""
      data-sheets={sheetsOpen ? String(location.sheets.length) : undefined}
      style={rootStyle}
    >
      <div
        className="relative mx-auto w-full overflow-hidden"
        style={{
          maxWidth: CHROME.column,
          height: '100dvh',
          backgroundColor: 'var(--color-surface-page)',
        }}
      >
        <div
          data-shell-tabs=""
          aria-hidden={sheetsOpen ? 'true' : undefined}
          className="absolute inset-0 overflow-hidden"
          style={{ zIndex: 0 }}
        >
          <div ref={behindRef} data-shell-behind={sheetsOpen ? '' : undefined} className="h-full">
            <TabStackView account={account} />
          </div>
        </div>
      </div>
      <BottomNav
        active={location.tab}
        onNavigate={core.switchTab}
        onOpenSettings={() => core.openSheet({ name: 'settings' }, { standalone: true })}
        onRetap={core.retap}
        hidden={chrome.tabBarHidden}
        covered={sheetsOpen}
      />
      <PageSheetHost />
      <KitDiscardSheet
        open={location.overlay === DISCARD_OVERLAY}
        onDiscard={() => core.resolveDiscard(true)}
        onKeep={() => core.resolveDiscard(false)}
      />
      <WhatsNewModal />
    </div>
  );
}
