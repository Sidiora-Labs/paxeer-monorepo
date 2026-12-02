import { fallbackBackTarget } from '@/components/nav/ShellHeader';
import { PHONE_WORDING, SHELL_WORDING } from './phoneWording';
import { describe, expect, it } from 'vitest';
import { isFullHeightSheet, sheetDismissible, sheetDragDismisses } from './PageSheetHost';
import { documentTitle, toastBottom } from './ShellLayout';
import { layerOffset, stackDefaultHeader, swipeFinishes } from './TabStackView';
import { keyboardInset } from './useKeyboardInset';
import type { SheetFrame } from './navigator';

function sheet(...names: string[]): SheetFrame[] {
  return names.map((name, i) => ({ id: `f${i}`, route: { name } }) as unknown as SheetFrame);
}

describe('stack', () => {
  it('moves the page beneath a pushed page to -30 % and keeps the top in place', () => {
    expect(layerOffset(0, 1)).toBe('0%');
    expect(layerOffset(0, 2)).toBe('-30%');
    expect(layerOffset(1, 2)).toBe('0%');
  });

  it('gives tab roots other than Wallet a large title of their tab', () => {
    expect(stackDefaultHeader('portfolio', true)).toEqual({ variant: 'root-account' });
    expect(stackDefaultHeader('swap', true)).toEqual({
      variant: 'root-account',
      title: 'Swap',
      largeTitle: true,
    });
    expect(stackDefaultHeader('transactions', true).title).toBe('Activity');
    expect(stackDefaultHeader('discover', false)).toEqual({ variant: 'pushed' });
  });

  it('finishes the back swipe past a third of the width or on a fling', () => {
    expect(swipeFinishes(200, 0, 390)).toBe(true);
    expect(swipeFinishes(50, 0, 390)).toBe(false);
    expect(swipeFinishes(10, 900, 390)).toBe(true);
  });
});

describe('sheets', () => {
  it('cannot be dragged or tapped away while a flow holds the shell', () => {
    expect(sheetDismissible([])).toBe(true);
    expect(sheetDismissible(['send'])).toBe(false);
    expect(sheetDragDismisses(200, 0)).toBe(true);
    expect(sheetDragDismisses(20, 100)).toBe(false);
  });

  it('takes the full height only for Settings and Send', () => {
    expect(isFullHeightSheet(sheet('accounts', 'settings'))).toBe(true);
    expect(isFullHeightSheet(sheet('send'))).toBe(true);
    expect(isFullHeightSheet(sheet('receive'))).toBe(false);
    expect(isFullHeightSheet(sheet('txDetail'))).toBe(false);
  });
});

describe('layout', () => {
  it('names the document after the page', () => {
    expect(documentTitle('Swap')).toBe('Swap · Wallet');
    expect(documentTitle(undefined)).toBe('Wallet');
  });

  it('measures the keyboard from the visual viewport', () => {
    expect(keyboardInset(844, 844, 0)).toBe(0);
    expect(keyboardInset(844, 500, 0)).toBe(344);
    expect(keyboardInset(844, 900, 0)).toBe(0);
  });

  it('places the toast above the tab bar, a pinned band, a sheet edge or the keyboard', () => {
    const base = { keyboardOpen: false, inSheet: false, tabBarShown: true, pinnedPx: 0 };
    expect(toastBottom(base)).toContain('--size-tab-clearance');
    expect(toastBottom({ ...base, pinnedPx: 60 })).toContain('60px');
    expect(toastBottom({ ...base, inSheet: true, tabBarShown: false })).not.toContain(
      '--size-tab-bar'
    );
    expect(toastBottom({ ...base, keyboardOpen: true })).toContain('--shell-keyboard-inset');
  });
});

describe('standalone phone chrome', () => {
  it('returns account history to the account and surfaces to Discover', () => {
    expect(fallbackBackTarget('/wallet/account/history/')).toBe('/wallet/account/');
    expect(fallbackBackTarget('/wallet/surfaces/bridge/')).toBe('/wallet/?screen=discover');
    expect(fallbackBackTarget('/wallet/privacy/')).toBe('/wallet/');
    expect(PHONE_WORDING.keepEditing).toBe('Keep editing');
    expect(PHONE_WORDING.discardTitle).toBe('Discard changes?');
    expect(PHONE_WORDING.primaryNavigation).toBe(SHELL_WORDING.nav.label);
    expect(SHELL_WORDING.nav.label).toBe('Main');
    expect(PHONE_WORDING.loading).toBe(SHELL_WORDING.loading);
    expect(PHONE_WORDING.accountFallback).toBe(SHELL_WORDING.account.fallback);
  });
});
