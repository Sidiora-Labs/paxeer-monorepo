/**
 * Keyboard shortcuts of the desktop interface. One listener on the document:
 * - Ctrl K / Cmd K toggles the palette, also from inside a field;
 * - "/" opens the palette when no field has focus;
 * - two-key sequences "g" + key go to a page (the second key within SEQUENCE_WINDOW_MS).
 * - Alt S / Alt R run Send / Receive; Alt Shift L runs the registered Lock action.
 * No single key runs an action. Nothing acts on the phone interface, while a dialog of another
 * owner is open (the palette's own dialog excepted), during text composition, or when another
 * handler already took the key.
 */

import type { ShellRouteName } from '@/domains/shell';

export const SEQUENCE_WINDOW_MS = 1000;

/** The leading key of every sequence. */
export const SEQUENCE_LEADER = 'g';

export const ACTION_SHORTCUTS: readonly {
  key: string;
  shift: boolean;
  itemKey: string;
}[] = [
  { key: 's', shift: false, itemKey: 'palette:action-send' },
  { key: 'r', shift: false, itemKey: 'palette:action-receive' },
  { key: 'l', shift: true, itemKey: 'lock:lock.lock-wallet' },
];

export interface ShortcutSequence {
  /** The second key, as `KeyboardEvent.key` gives it. */
  key: string;
  /** The route it leads to. */
  screen: ShellRouteName;
  /** Wording key of the page's name (see `wording.ts`). */
  labelKey: string;
}

/** The sequences: "g" then the key. Data, read by the listener and by the palette's hints. */
export const SEQUENCES: readonly ShortcutSequence[] = [
  { key: 'w', screen: 'portfolio', labelKey: 'page.wallet' },
  { key: 's', screen: 'swap', labelKey: 'page.swap' },
  { key: 'a', screen: 'transactions', labelKey: 'page.activity' },
  { key: 'd', screen: 'discover', labelKey: 'page.discover' },
  { key: ',', screen: 'settings', labelKey: 'page.settings' },
];

/** The sequence that leads to a route, if any (for the hint of a page row). */
export function sequenceFor(screen: ShellRouteName): ShortcutSequence | undefined {
  return SEQUENCES.find((s) => s.screen === screen);
}

/** The data attribute the palette's dialog carries, so it does not count as another owner's dialog. */
export const PALETTE_DIALOG_ATTRIBUTE = 'data-command-palette';

const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
  '',
]);

/** True for a text field, a text area, a select or an editable element. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).tagName !== 'string') return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  if (el.isContentEditable) return true;
  const editable = el.closest?.('[contenteditable]');
  return Boolean(editable && editable.getAttribute('contenteditable') !== 'false');
}

/** True when a modal dialog that is not the palette is in the document. */
export function isForeignDialogOpen(doc: Document): boolean {
  const dialogs = doc.querySelectorAll<HTMLElement>(
    '[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open]'
  );
  for (const d of dialogs) {
    if (!d.closest(`[${PALETTE_DIALOG_ATTRIBUTE}]`)) return true;
  }
  return false;
}

export function isDesktopInterface(doc: Document): boolean {
  return doc.documentElement.getAttribute('data-interface') === 'desktop';
}

export interface ShortcutActions {
  togglePalette(): void;
  openPalette(): void;
  isPaletteOpen(): boolean;
  /** Goes to a page; false when it could not (no shell yet). */
  go(screen: ShellRouteName): boolean;
  runItem?(key: string): boolean;
}

export interface ShortcutEnvironment {
  isDesktop(): boolean;
  isForeignDialogOpen(): boolean;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ShortcutHandler {
  onKeyDown(event: KeyboardEvent): void;
  /** True while a "g" waits for its second key. */
  pending(): boolean;
  dispose(): void;
}

/**
 * A dialog of another owner that is on its way out (its exit animation) still blocks; an opening asked for
 * meanwhile waits this long for it to leave, checking at this step, and is dropped if it stays.
 */
export const DIALOG_SETTLE_MS = 1000;
export const DIALOG_SETTLE_STEP_MS = 50;

function isModK(event: KeyboardEvent): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'k'
  );
}

/** The key handler without the DOM listener (testable with fake timers). */
export function createShortcutHandler(
  actions: ShortcutActions,
  env: ShortcutEnvironment
): ShortcutHandler {
  let timer: unknown = null;
  let waiting = false;

  let settleTimer: unknown = null;

  const cancel = () => {
    waiting = false;
    if (timer !== null) env.clearTimeout(timer);
    timer = null;
  };

  const cancelSettle = () => {
    if (settleTimer !== null) env.clearTimeout(settleTimer);
    settleTimer = null;
  };

  /** Opens the palette once the dialog in the way has left, within the settle window. */
  const openAfterDialog = () => {
    cancelSettle();
    let waited = 0;
    const check = () => {
      settleTimer = null;
      if (!env.isDesktop() || actions.isPaletteOpen()) return;
      if (!env.isForeignDialogOpen()) {
        actions.openPalette();
        return;
      }
      waited += DIALOG_SETTLE_STEP_MS;
      if (waited < DIALOG_SETTLE_MS) settleTimer = env.setTimeout(check, DIALOG_SETTLE_STEP_MS);
    };
    settleTimer = env.setTimeout(check, DIALOG_SETTLE_STEP_MS);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.key === 'Process') return;
    if (!env.isDesktop()) {
      cancel();
      return;
    }
    cancelSettle();
    const paletteOpen = actions.isPaletteOpen();
    if (!paletteOpen && env.isForeignDialogOpen()) {
      cancel();
      // The key stays with the dialog; the palette opens only if the dialog was leaving.
      const opener =
        isModK(event) ||
        (event.key === '/' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !isEditableTarget(event.target));
      if (opener && !event.repeat) openAfterDialog();
      return;
    }

    if (isModK(event)) {
      cancel();
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      actions.togglePalette();
      return;
    }

    // Everything below: never from a field, never while the palette is open (it owns its keys).
    if (paletteOpen || isEditableTarget(event.target)) {
      cancel();
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey) {
      cancel();
      const shortcut = ACTION_SHORTCUTS.find(
        (item) =>
          item.shift === event.shiftKey &&
          (event.code
            ? event.code === `Key${item.key.toUpperCase()}`
            : event.key.toLowerCase() === item.key)
      );
      if (shortcut && !event.repeat && actions.runItem?.(shortcut.itemKey)) event.preventDefault();
      return;
    }
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (!plain) {
      cancel();
      return;
    }

    if (waiting) {
      cancel();
      const seq = SEQUENCES.find((s) => s.key === event.key);
      if (seq && actions.go(seq.screen)) event.preventDefault();
      return;
    }

    if (event.key === '/') {
      event.preventDefault();
      actions.openPalette();
      return;
    }

    if (event.key === SEQUENCE_LEADER && !event.shiftKey && !event.repeat) {
      waiting = true;
      timer = env.setTimeout(() => {
        waiting = false;
        timer = null;
      }, SEQUENCE_WINDOW_MS);
    }
  };

  return {
    onKeyDown,
    pending: () => waiting,
    dispose: () => {
      cancel();
      cancelSettle();
    },
  };
}

/** Installs the one document listener; returns the call that removes it. */
export function installShortcuts(doc: Document, actions: ShortcutActions): () => void {
  const view = doc.defaultView ?? window;
  const handler = createShortcutHandler(actions, {
    isDesktop: () => isDesktopInterface(doc),
    isForeignDialogOpen: () => isForeignDialogOpen(doc),
    setTimeout: (fn, ms) => view.setTimeout(fn, ms),
    clearTimeout: (h) => view.clearTimeout(h as number),
  });
  const listener = (event: KeyboardEvent) => handler.onKeyDown(event);
  doc.addEventListener('keydown', listener);
  return () => {
    handler.dispose();
    doc.removeEventListener('keydown', listener);
  };
}
