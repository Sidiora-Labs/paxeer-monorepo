import { describe, expect, it } from 'vitest';
import type { ShellRoute, ShellRouteName } from '@/domains/shell';
import { initialLocation, type ShellFrame, type ShellLocation } from '../navigator';
import { desktopPresentation } from '../registerShellRoute';
import {
  DESKTOP_MEASURE,
  headingId,
  pageKey,
  isDesktopPageReturn,
  isDesktopTabChange,
  presentLocation,
  type PresentationOf,
  type RoutePresentation,
} from './presentation';

let n = 0;
const f = (route: ShellRoute): ShellFrame => ({ id: `f${(n += 1)}`, route });
const loc = (over: Partial<ShellLocation> = {}): ShellLocation => ({
  ...initialLocation('portfolio'),
  ...over,
});
const present = (
  l: ShellLocation,
  anchors: ShellRouteName[] = [],
  of: PresentationOf = desktopPresentation
) => presentLocation(l, of, { anchors: new Set(anchors) });
const withHints =
  (hints: Partial<Record<ShellRouteName, Partial<RoutePresentation>>>): PresentationOf =>
  (route) => ({ ...desktopPresentation(route), ...(hints[route.name] ?? {}) });

describe('the page', () => {
  it('shows the tab root as a wide page without a back link', () => {
    const scene = present(loc());
    expect(scene.page.frame.id).toBe('root:portfolio');
    expect(scene.page.origin).toBe('tab');
    expect(scene.page.layout).toBe('wide');
    expect(scene.page.back).toBeNull();
    expect(scene.modal).toBeNull();
    expect(scene.popover).toBeNull();
    expect(scene.pageInteractive).toBe(true);
  });

  it('hides the heading of a page with its own hero only', () => {
    expect(present(loc()).page.headingHidden).toBe(true);
    const swap = loc({ tab: 'swap' });
    expect(present(swap).page.headingHidden).toBe(false);
  });

  it('shows the top of the current stack with a back link to the frame below', () => {
    const base = loc();
    const token = f({ name: 'token-detail', token: 'pax' });
    const l = { ...base, stacks: { ...base.stacks, portfolio: [...base.stacks.portfolio, token] } };
    const scene = present(l);
    expect(scene.page.frame).toBe(token);
    expect(scene.page.back).toEqual({ to: base.stacks.portfolio[0], action: 'pop' });
    expect(scene.pageFrames.map((e) => [e.kind, e.shown, e.isTop])).toEqual([
      ['tab-root', false, false],
      ['pushed', true, true],
    ]);
  });

  it('uses the form width of a page and the default when none is given', () => {
    const base = loc();
    const names = f({ name: 'pns' });
    const l = { ...base, stacks: { ...base.stacks, portfolio: [...base.stacks.portfolio, names] } };
    expect(present(l).page).toMatchObject({ layout: 'form', width: DESKTOP_MEASURE.form });
    expect(present(l, [], withHints({ pns: { width: 512 } })).page.width).toBe(512);
  });

  it('only shows frames of the current tab', () => {
    const scene = present(loc({ tab: 'transactions' }));
    expect(scene.page.frame.id).toBe('root:transactions');
    expect(scene.pageFrames).toHaveLength(1);
  });

  it('presents a page-form sheet as the page, with a back link that closes the sheet', () => {
    const send = f({ name: 'send' });
    const scene = present(loc({ sheets: [[send]] }));
    expect(scene.page).toMatchObject({
      frame: send,
      origin: 'sheet',
      sheetId: send.id,
      layout: 'form',
    });
    expect(scene.page.back).toEqual({ to: scene.pageFrames[0].frame, action: 'close-sheet' });
    expect(scene.modal).toBeNull();
    expect(scene.pageFrames.find((e) => e.frame === send)).toMatchObject({
      kind: 'sheet-root',
      shown: true,
    });
    expect(scene.pageFrames[0].shown).toBe(false);
  });

  it('gives a page of a page sheet a back link that pops to the page below', () => {
    const send = f({ name: 'send' });
    const review = f({ name: 'send', page: 'review' });
    const scene = present(loc({ sheets: [[send, review]] }));
    expect(scene.page.frame).toBe(review);
    expect(scene.page.back).toEqual({ to: send, action: 'pop' });
    expect(pageKey(scene)).toBe(review.id);
  });

  it('keeps a modal page of a page sheet above the page', () => {
    const send = f({ name: 'send' });
    const confirm = f({ name: 'send', page: 'confirm' });
    const scene = present(loc({ sheets: [[send, confirm]] }), [], (route) =>
      'page' in route && route.page === 'confirm'
        ? { layout: 'form', form: 'alertdialog' }
        : desktopPresentation(route)
    );
    expect(scene.page.frame).toBe(send);
    expect(scene.modal).toMatchObject({
      form: 'alertdialog',
      frame: confirm,
      close: 'pop',
      canGoBack: false,
    });
    expect(scene.pageInteractive).toBe(false);
  });
});

describe('settings', () => {
  it('shows the settings root as the list page, hiding the accounts frame below it', () => {
    const host = f({ name: 'accounts' });
    const settings = f({ name: 'settings' });
    const scene = present(loc({ sheets: [[host, settings]] }), ['accounts']);
    expect(scene.page.frame).toBe(settings);
    expect(scene.page.layout).toBe('wide');
    expect(scene.page.settings).toEqual({ root: settings, pane: null, paneDepth: 0 });
    expect(scene.popover).toBeNull();
    expect(scene.modal).toBeNull();
    expect(scene.pageFrames.some((e) => e.frame === host)).toBe(false);
    expect(scene.page.back?.action).toBe('close-sheet');
  });

  it('shows a settings page as the pane beside the list', () => {
    const host = f({ name: 'accounts' });
    const settings = f({ name: 'settings' });
    const theme = f({ name: 'settings', page: 'appearance' });
    const scene = present(loc({ sheets: [[host, settings, theme]] }));
    expect(scene.page.frame).toBe(settings);
    expect(scene.page.settings).toEqual({ root: settings, pane: theme, paneDepth: 1 });
    const roles = scene.pageFrames.filter((e) => e.sheetId).map((e) => [e.role, e.shown]);
    expect(roles).toEqual([
      ['settings', true],
      ['pane', true],
    ]);
    expect(pageKey(scene)).toBe(`${settings.id}/${theme.id}`);
  });

  it('counts the depth of nested panes and shows only the deepest', () => {
    const settings = f({ name: 'settings' });
    const security = f({ name: 'settings', page: 'security' });
    const phrase = f({ name: 'settings', page: 'security/phrase' });
    const scene = present(loc({ sheets: [[settings, security, phrase]] }));
    expect(scene.page.settings).toEqual({ root: settings, pane: phrase, paneDepth: 2 });
    expect(scene.pageFrames.find((e) => e.frame === security)?.shown).toBe(false);
  });

  it('opens a dialog from a settings pane above the split', () => {
    const settings = f({ name: 'settings' });
    const pane = f({ name: 'settings', page: 'network' });
    const receive = f({ name: 'receive' });
    const scene = present(loc({ sheets: [[settings, pane], [receive]] }));
    expect(scene.page.settings?.pane).toBe(pane);
    expect(scene.modal).toMatchObject({ form: 'dialog', frame: receive, close: 'close-sheet' });
  });
});

describe('dialogs', () => {
  it('shows a dialog-form sheet as a dialog over the current page', () => {
    const receive = f({ name: 'receive' });
    const scene = present(loc({ sheets: [[receive]] }));
    expect(scene.page.frame.id).toBe('root:portfolio');
    expect(scene.modal).toMatchObject({
      form: 'dialog',
      frame: receive,
      sheetId: receive.id,
      kind: 'sheet-root',
      width: DESKTOP_MEASURE.dialog,
      canGoBack: false,
      close: 'close-sheet',
      fromPopover: false,
    });
    expect(scene.pageInteractive).toBe(false);
  });

  it('makes the pages of a dialog sheet the dialog pages, with a back control', () => {
    const receive = f({ name: 'receive' });
    const share = f({ name: 'receive', page: 'share' });
    const scene = present(loc({ sheets: [[receive, share]] }));
    expect(scene.modal?.frames).toEqual([receive, share]);
    expect(scene.modal).toMatchObject({ frame: share, canGoBack: true, kind: 'sheet-page' });
  });

  it('presents the swap review as an alertdialog', () => {
    const review = f({ name: 'swap-review' });
    const scene = present(loc({ tab: 'swap', sheets: [[review]] }));
    expect(scene.modal).toMatchObject({ form: 'alertdialog', frame: review });
    expect(scene.page.frame.id).toBe('root:swap');
  });

  it('takes the registered width of a dialog', () => {
    const detail = f({ name: 'tx-detail', hash: 'h' });
    const scene = present(
      loc({ sheets: [[detail]] }),
      [],
      withHints({ 'tx-detail': { width: 512 } })
    );
    expect(scene.modal?.width).toBe(512);
  });

  it('closes the whole sheet when a dialog sits above a popover host', () => {
    const host = f({ name: 'accounts' });
    const receive = f({ name: 'receive' });
    const scene = present(loc({ sheets: [[host, receive]] }), ['accounts']);
    expect(scene.popover).toBeNull();
    expect(scene.modal).toMatchObject({ frame: receive, close: 'close-sheet', frames: [receive] });
  });

  it('shows the top dialog only when two dialog sheets are open', () => {
    const receive = f({ name: 'receive' });
    const detail = f({ name: 'tx-detail', hash: 'h' });
    const scene = present(loc({ sheets: [[receive], [detail]] }));
    expect(scene.modal?.frame).toBe(detail);
  });
});

describe('popovers', () => {
  it('shows the accounts sheet as a popover at its anchor', () => {
    const accounts = f({ name: 'accounts' });
    const scene = present(loc({ sheets: [[accounts]] }), ['accounts']);
    expect(scene.popover).toEqual({
      frame: accounts,
      kind: 'sheet-root',
      sheetId: accounts.id,
      anchor: 'accounts',
      close: 'close-sheet',
    });
    expect(scene.modal).toBeNull();
    expect(scene.pageInteractive).toBe(true);
  });

  it('falls back to a dialog when no anchor is mounted', () => {
    const tokens = f({ name: 'manage-tokens' });
    const scene = present(loc({ sheets: [[tokens]] }));
    expect(scene.popover).toBeNull();
    expect(scene.modal).toMatchObject({
      form: 'dialog',
      frame: tokens,
      fromPopover: true,
      width: DESKTOP_MEASURE.dialog,
    });
  });

  it('pops a popover page back to its root', () => {
    const accounts = f({ name: 'accounts' });
    const edit = f({ name: 'accounts', page: 'edit' });
    const scene = present(loc({ sheets: [[accounts, edit]] }), ['accounts']);
    expect(scene.popover).toMatchObject({ frame: edit, kind: 'sheet-page', close: 'pop' });
  });

  it('keeps a dialog beneath an anchored popover', () => {
    const receive = f({ name: 'receive' });
    const accounts = f({ name: 'accounts' });
    const scene = present(loc({ sheets: [[receive], [accounts]] }), ['accounts']);
    expect(scene.popover?.frame).toBe(accounts);
    expect(scene.modal?.frame).toBe(receive);
  });
});

describe('overlays', () => {
  it('draws the discard prompt and blocks the page', () => {
    const scene = present({ ...loc(), overlay: 'discard' });
    expect(scene.discard).toBe(true);
    expect(scene.overlay).toBeNull();
    expect(scene.pageInteractive).toBe(false);
  });

  it('leaves a view overlay to its view', () => {
    const scene = present({ ...loc(), overlay: 'token-menu' });
    expect(scene.discard).toBe(false);
    expect(scene.overlay).toBe('token-menu');
    expect(scene.pageInteractive).toBe(true);
  });
});

describe('ids', () => {
  it('names the heading of a frame like the phone title', () => {
    expect(headingId({ id: 'root:swap', route: { name: 'swap' } })).toBe('shell-title-root:swap');
  });
});

function pageSheetBackNamesTheLowerPage() {
  const send = f({ name: 'send' });
  const review = f({ name: 'send', page: 'review' });
  const receive = f({ name: 'receive' });
  const settings = f({ name: 'settings' });
  const pane = f({ name: 'settings', page: 'preferences' });
  const scene = present(loc({ sheets: [[send, review], [receive], [settings, pane]] }));
  expect(scene.page.back).toEqual({ to: review, action: 'close-sheet' });
  expect(scene.page.settings?.pane).toBe(pane);
}
it(pageSheetBackNamesTheLowerPage.name, pageSheetBackNamesTheLowerPage);

function desktopPageReturnsToAnAncestorAndNotToAForwardPageOrAnotherTab() {
  const base = loc();
  const token = f({ name: 'token-detail', token: 'pax' });
  const home = present(base);
  const detail = present({
    ...base,
    stacks: { ...base.stacks, portfolio: [...base.stacks.portfolio, token] },
  });
  expect(isDesktopPageReturn(home, detail)).toBe(false);
  expect(isDesktopPageReturn(detail, home)).toBe(true);
  expect(isDesktopTabChange(home, detail)).toBe(false);
  const swap = present({ ...base, tab: 'swap' });
  expect(isDesktopPageReturn(detail, swap)).toBe(false);
  expect(isDesktopTabChange(detail, swap)).toBe(true);
  const settings = f({ name: 'settings' });
  const pane = f({ name: 'settings', page: 'network' });
  const list = present({ ...base, sheets: [[settings]] });
  const split = present({ ...base, sheets: [[settings, pane]] });
  expect(isDesktopPageReturn(list, split)).toBe(false);
  expect(isDesktopPageReturn(split, list)).toBe(true);
  expect(isDesktopPageReturn(split, home)).toBe(true);
}
it(
  desktopPageReturnsToAnAncestorAndNotToAForwardPageOrAnotherTab.name,
  desktopPageReturnsToAnAncestorAndNotToAForwardPageOrAnotherTab
);
