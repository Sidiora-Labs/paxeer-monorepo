import { afterEach, describe, expect, it } from 'vitest';
import { DESKTOP_FORM, SHELL_ROUTE_NAMES } from '@/domains/shell';
import {
  desktopPresentation,
  getShellRoute,
  isShellRouteRegistered,
  registerShellRoute,
  registryConfig,
  resetShellRoutes,
} from './registerShellRoute';

const Empty = () => null;

afterEach(() => resetShellRoutes());

describe('shell route registry: desktop presentation', () => {
  it('has a default form for every route', () => {
    for (const name of SHELL_ROUTE_NAMES) expect(DESKTOP_FORM[name]).toBeDefined();
    expect(DESKTOP_FORM.accounts.form).toBe('popover');
    expect(DESKTOP_FORM.send).toEqual({ layout: 'form', form: 'page' });
    expect(DESKTOP_FORM['swap-review'].form).toBe('alertdialog');
    expect(DESKTOP_FORM['tx-detail'].form).toBe('dialog');
  });

  it('uses the defaults without a hint; Settings pages are panes', () => {
    expect(desktopPresentation({ name: 'portfolio' })).toEqual({
      layout: 'wide',
      form: 'page',
      width: undefined,
    });
    expect(desktopPresentation({ name: 'settings', page: 'appearance' }).form).toBe('pane');
    expect(desktopPresentation({ name: 'send', page: 'to' }).form).toBe('page');
  });

  it('takes the route and page hints, page patterns included', () => {
    registerShellRoute({
      screen: 'send',
      kind: 'sheet',
      parent: 'portfolio',
      component: Empty,
      pages: { 'to/amount/review': Empty },
      desktop: { width: 480, pages: { 'to/amount/review': { form: 'alertdialog', width: 420 } } },
    });
    registerShellRoute({
      screen: 'settings',
      kind: 'sheet',
      parent: 'accounts',
      component: Empty,
      desktop: {
        pages: {
          'network/rpc': { form: 'dialog', width: 420 },
          'contacts/edit/:id': { form: 'dialog' },
        },
      },
    });
    expect(desktopPresentation({ name: 'send' })).toEqual({
      layout: 'form',
      form: 'page',
      width: 480,
    });
    expect(desktopPresentation({ name: 'send', page: 'to/amount/review' })).toEqual({
      layout: 'form',
      form: 'alertdialog',
      width: 420,
    });
    expect(desktopPresentation({ name: 'settings', page: 'network/rpc' }).form).toBe('dialog');
    expect(desktopPresentation({ name: 'settings', page: 'contacts/edit/abc' }).form).toBe(
      'dialog'
    );
    expect(desktopPresentation({ name: 'settings', page: 'network' }).form).toBe('pane');
    expect(registryConfig.desktopForm?.({ name: 'send', page: 'to/amount/review' })).toBe(
      'alertdialog'
    );
  });

  it('merges the desktop hint of a later registration and exposes it through getShellRoute', () => {
    registerShellRoute({
      screen: 'pns',
      kind: 'pushed',
      parent: 'discover',
      component: Empty,
      desktop: { layout: 'form' },
    });
    registerShellRoute({
      screen: 'pns',
      kind: 'pushed',
      parent: 'discover',
      component: Empty,
      desktop: { pages: { 'name/:label': { form: 'page' } } },
    });
    const def = getShellRoute('pns');
    expect(def?.desktop?.layout).toBe('form');
    expect(Object.keys(def?.desktop?.pages ?? {})).toEqual(['name/:label']);
    expect(getShellRoute('receive')).toBeUndefined();
  });

  it('refuses a desktop page key that is not a page path', () => {
    expect(() =>
      registerShellRoute({
        screen: 'receive',
        kind: 'sheet',
        parent: 'portfolio',
        component: Empty,
        desktop: { pages: { 'Bad Key': { form: 'dialog' } } },
      })
    ).toThrow(/not a page path/);
  });
});

function legacyContactsUseTheSettingsRegistration() {
  expect(registryConfig.hasRoute('contacts')).toBe(false);
  registerShellRoute({
    screen: 'settings',
    kind: 'sheet',
    parent: 'accounts',
    component: Empty,
    pages: { contacts: Empty },
  });
  expect(registryConfig.hasRoute('contacts')).toBe(true);
  expect(registryConfig.hasPage('settings', 'contacts')).toBe(true);
  expect(registryConfig.hasPage('settings', 'unknown')).toBe(false);
}
it(legacyContactsUseTheSettingsRegistration.name, legacyContactsUseTheSettingsRegistration);

function notificationRoutesUseCanonicalRegistrations() {
  expect(isShellRouteRegistered('portfolio')).toBe(true);
  expect(isShellRouteRegistered('contacts')).toBe(false);
  registerShellRoute({
    screen: 'settings',
    kind: 'sheet',
    parent: 'accounts',
    component: Empty,
    pages: { contacts: Empty },
  });
  expect(isShellRouteRegistered('contacts')).toBe(true);
  expect(isShellRouteRegistered('settings')).toBe(true);
  expect(registryConfig.hasRoute('contacts')).toBe(true);
  expect(isShellRouteRegistered('tx-detail')).toBe(false);
}
it(notificationRoutesUseCanonicalRegistrations.name, notificationRoutesUseCanonicalRegistrations);
