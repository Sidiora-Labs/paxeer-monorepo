// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIALOG_SETTLE_MS,
  DIALOG_SETTLE_STEP_MS,
  PALETTE_DIALOG_ATTRIBUTE,
  SEQUENCES,
  SEQUENCE_WINDOW_MS,
  createShortcutHandler,
  installShortcuts,
  isEditableTarget,
  isForeignDialogOpen,
  sequenceFor,
  type ShortcutActions,
} from './shortcuts';

let open = false;
let desktop = true;
let foreign = false;
let actions: ShortcutActions & {
  togglePalette: ReturnType<typeof vi.fn>;
  openPalette: ReturnType<typeof vi.fn>;
  go: ReturnType<typeof vi.fn>;
};

function makeHandler() {
  return createShortcutHandler(actions, {
    isDesktop: () => desktop,
    isForeignDialogOpen: () => foreign,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });
}

function key(
  k: string,
  init: KeyboardEventInit & { target?: EventTarget } = {}
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  if (init.target) Object.defineProperty(event, 'target', { value: init.target });
  return event;
}

beforeEach(() => {
  vi.useFakeTimers();
  open = false;
  desktop = true;
  foreign = false;
  actions = {
    togglePalette: vi.fn(() => {
      open = !open;
    }),
    openPalette: vi.fn(() => {
      open = true;
    }),
    isPaletteOpen: () => open,
    go: vi.fn(() => true),
  };
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-interface');
});

describe('the table of sequences', () => {
  it('leads g w, g s, g a, g d and g , to their pages', () => {
    expect(SEQUENCES.map((s) => [s.key, s.screen])).toEqual([
      ['w', 'portfolio'],
      ['s', 'swap'],
      ['a', 'transactions'],
      ['d', 'discover'],
      [',', 'settings'],
    ]);
    expect(sequenceFor('swap')?.key).toBe('s');
    expect(sequenceFor('pns')).toBeUndefined();
  });
});

describe('Ctrl/Cmd K', () => {
  it('toggles the palette with Ctrl or Cmd, also from inside a field', () => {
    const h = makeHandler();
    const e1 = key('k', { ctrlKey: true });
    h.onKeyDown(e1);
    expect(actions.togglePalette).toHaveBeenCalledTimes(1);
    expect(e1.defaultPrevented).toBe(true);
    const input = document.createElement('input');
    h.onKeyDown(key('K', { metaKey: true, target: input }));
    expect(actions.togglePalette).toHaveBeenCalledTimes(2);
  });

  it('does not toggle on a held key, with Shift or Alt, or when another handler took it', () => {
    const h = makeHandler();
    h.onKeyDown(key('k', { ctrlKey: true, repeat: true }));
    h.onKeyDown(key('k', { ctrlKey: true, shiftKey: true }));
    h.onKeyDown(key('k', { ctrlKey: true, altKey: true }));
    const taken = key('k', { ctrlKey: true });
    taken.preventDefault();
    h.onKeyDown(taken);
    expect(actions.togglePalette).not.toHaveBeenCalled();
  });

  it('acts on nothing while a dialog of another owner is open, but closes an open palette', () => {
    const h = makeHandler();
    foreign = true;
    h.onKeyDown(key('k', { ctrlKey: true }));
    h.onKeyDown(key('/'));
    expect(actions.togglePalette).not.toHaveBeenCalled();
    expect(actions.openPalette).not.toHaveBeenCalled();
    open = true;
    h.onKeyDown(key('k', { ctrlKey: true }));
    expect(actions.togglePalette).toHaveBeenCalledTimes(1);
  });
});

describe('a dialog of another owner on its way out', () => {
  it('opens the palette once the dialog has left, without taking the key', () => {
    const h = makeHandler();
    foreign = true;
    const e = key('k', { ctrlKey: true });
    h.onKeyDown(e);
    expect(e.defaultPrevented).toBe(false);
    expect(actions.openPalette).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DIALOG_SETTLE_STEP_MS);
    expect(actions.openPalette).not.toHaveBeenCalled();
    foreign = false;
    vi.advanceTimersByTime(DIALOG_SETTLE_STEP_MS);
    expect(actions.openPalette).toHaveBeenCalledTimes(1);
  });

  it('drops the opening when the dialog stays open', () => {
    const h = makeHandler();
    foreign = true;
    h.onKeyDown(key('/'));
    vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2);
    foreign = false;
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(actions.openPalette).not.toHaveBeenCalled();
    expect(actions.togglePalette).not.toHaveBeenCalled();
  });

  it('waits for nothing on a key typed into the dialog', () => {
    const h = makeHandler();
    foreign = true;
    h.onKeyDown(key('/', { target: document.createElement('input') }));
    h.onKeyDown(key('g'));
    foreign = false;
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(actions.openPalette).not.toHaveBeenCalled();
  });
});

describe('"/"', () => {
  it('opens the palette outside a field', () => {
    const h = makeHandler();
    const e = key('/');
    h.onKeyDown(e);
    expect(actions.openPalette).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('types into a text field, a text area, a select or an editable element', () => {
    const h = makeHandler();
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editable.append(child);
    document.body.append(editable);
    for (const target of [
      document.createElement('input'),
      document.createElement('textarea'),
      document.createElement('select'),
      editable,
      child,
    ]) {
      const e = key('/', { target });
      h.onKeyDown(e);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(actions.openPalette).not.toHaveBeenCalled();
  });

  it('acts from a checkbox or a button, which take no text', () => {
    const h = makeHandler();
    const box = document.createElement('input');
    box.type = 'checkbox';
    h.onKeyDown(key('/', { target: box }));
    open = false;
    h.onKeyDown(key('/', { target: document.createElement('button') }));
    expect(actions.openPalette).toHaveBeenCalledTimes(2);
  });
});

describe('the "g" sequences', () => {
  it('goes to the page of the second key within the window', () => {
    const h = makeHandler();
    h.onKeyDown(key('g'));
    expect(h.pending()).toBe(true);
    vi.advanceTimersByTime(SEQUENCE_WINDOW_MS - 1);
    const e = key('w');
    h.onKeyDown(e);
    expect(actions.go).toHaveBeenCalledWith('portfolio');
    expect(e.defaultPrevented).toBe(true);
    expect(h.pending()).toBe(false);
    h.onKeyDown(key('g'));
    h.onKeyDown(key(','));
    expect(actions.go).toHaveBeenLastCalledWith('settings');
  });

  it('forgets the "g" after the window', () => {
    const h = makeHandler();
    h.onKeyDown(key('g'));
    vi.advanceTimersByTime(SEQUENCE_WINDOW_MS);
    expect(h.pending()).toBe(false);
    h.onKeyDown(key('s'));
    expect(actions.go).not.toHaveBeenCalled();
  });

  it('ends the sequence on a key that is not in the table', () => {
    const h = makeHandler();
    h.onKeyDown(key('g'));
    h.onKeyDown(key('x'));
    h.onKeyDown(key('w'));
    expect(actions.go).not.toHaveBeenCalled();
  });

  it('does not take the key when the page could not be reached', () => {
    actions.go.mockReturnValue(false);
    const h = makeHandler();
    h.onKeyDown(key('g'));
    const e = key('a');
    h.onKeyDown(e);
    expect(actions.go).toHaveBeenCalledWith('transactions');
    expect(e.defaultPrevented).toBe(false);
  });

  it('never starts from a field, with a modifier, with Shift G or while the palette is open', () => {
    const h = makeHandler();
    h.onKeyDown(key('g', { target: document.createElement('input') }));
    expect(h.pending()).toBe(false);
    h.onKeyDown(key('g', { ctrlKey: true }));
    expect(h.pending()).toBe(false);
    h.onKeyDown(key('G', { shiftKey: true }));
    expect(h.pending()).toBe(false);
    open = true;
    h.onKeyDown(key('g'));
    expect(h.pending()).toBe(false);
  });

  it('ends a waiting "g" when focus moved into a field', () => {
    const h = makeHandler();
    h.onKeyDown(key('g'));
    h.onKeyDown(key('w', { target: document.createElement('input') }));
    expect(actions.go).not.toHaveBeenCalled();
    expect(h.pending()).toBe(false);
  });
});

describe('no single-key action', () => {
  it('ignores s, r, Shift L and every other single key', () => {
    const h = makeHandler();
    for (const k of ['s', 'r', 'L', 'w', 'Enter', 'Escape']) {
      const e = key(k, { shiftKey: k === 'L' });
      h.onKeyDown(e);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(actions.go).not.toHaveBeenCalled();
    expect(actions.openPalette).not.toHaveBeenCalled();
    expect(actions.togglePalette).not.toHaveBeenCalled();
  });
});

describe('the phone interface', () => {
  it('acts on nothing at all', () => {
    desktop = false;
    const h = makeHandler();
    h.onKeyDown(key('k', { metaKey: true }));
    h.onKeyDown(key('/'));
    h.onKeyDown(key('g'));
    h.onKeyDown(key('w'));
    expect(actions.togglePalette).not.toHaveBeenCalled();
    expect(actions.openPalette).not.toHaveBeenCalled();
    expect(actions.go).not.toHaveBeenCalled();
  });

  it('ignores composition', () => {
    const h = makeHandler();
    h.onKeyDown(key('/', { isComposing: true }));
    expect(actions.openPalette).not.toHaveBeenCalled();
  });
});

describe('the DOM helpers and the installed listener', () => {
  it('tells an editable target', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(document.createElement('div'))).toBe(false);
    const search = document.createElement('input');
    search.type = 'search';
    expect(isEditableTarget(search)).toBe(true);
  });

  it('tells a dialog of another owner from the palette', () => {
    expect(isForeignDialogOpen(document)).toBe(false);
    const own = document.createElement('div');
    own.setAttribute(PALETTE_DIALOG_ATTRIBUTE, '');
    own.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    document.body.append(own);
    expect(isForeignDialogOpen(document)).toBe(false);
    const other = document.createElement('div');
    other.setAttribute('role', 'alertdialog');
    document.body.append(other);
    expect(isForeignDialogOpen(document)).toBe(true);
  });

  it('listens on the document on the desktop interface and stops when removed', () => {
    const remove = installShortcuts(document, actions);
    document.body.dispatchEvent(key('/'));
    expect(actions.openPalette).not.toHaveBeenCalled();
    document.documentElement.setAttribute('data-interface', 'desktop');
    document.body.dispatchEvent(key('/'));
    expect(actions.openPalette).toHaveBeenCalledTimes(1);
    open = false;
    remove();
    document.body.dispatchEvent(key('/'));
    expect(actions.openPalette).toHaveBeenCalledTimes(1);
  });
});
