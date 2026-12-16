// @vitest-environment jsdom
import { act, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellRoute } from '@/domains/shell';
import { PageLinks } from '@/components/nav/PageLinks';
import type { ShellCore } from '../context';
import { registerShellRoute, registryConfig, resetShellRoutes } from '../registerShellRoute';
import { ShellProvider } from '../ShellProvider';
import { useFrame, useShellCore, useShellHeader } from '../useShell';
import { registerDesktopAnchor } from './anchors';
import { DesktopOverlayLayers } from './DesktopOverlayHost';
import { DesktopPageRegion } from './DesktopPageRegion';
import { SettingsSplit } from './SettingsSplit';
import { useDesktopScene } from './useDesktopScene';
import { PAGE_ENTER, PAGE_HEADING, PANE_HEADING } from './styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;

function View({ route }: { route: ShellRoute }) {
  const frame = useFrame();
  const core = useShellCore();
  const page = 'page' in route ? route.page : undefined;
  return (
    <div data-view={route.name} data-page={page ?? ''} data-kind={frame.kind}>
      {route.name === 'portfolio' ? (
        <button
          type="button"
          data-open-token=""
          onClick={() => core.push({ name: 'token-detail', token: 'pax' })}
        >
          PAX
        </button>
      ) : null}
    </div>
  );
}
function TitledView({ route }: { route: ShellRoute }) {
  useShellHeader({ variant: 'pushed', title: 'Own title' }, []);
  return <View route={route} />;
}
function PaneWithButton({ route }: { route: ShellRoute }) {
  const page = 'page' in route ? route.page : '';
  return (
    <div data-view="pane" data-page={page}>
      <button type="button" data-pane-control={page}>
        Row
      </button>
    </div>
  );
}
/** The controls Tab visits, in document order: not disabled, not under `hidden` or `inert`. */
function tabbable(): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('button, a[href], input, [tabindex]')
  ).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      el.closest('[hidden]') === null &&
      el.closest('[inert]') === null
  );
}
function SettingsRoot() {
  const core = useShellCore();
  const top = core.location.sheets.at(-1)?.at(-1)?.route;
  return (
    <SettingsSplit
      sections={[
        { page: 'appearance', label: 'Appearance' },
        { page: 'network', label: 'Network' },
      ]}
      current={top?.name === 'settings' ? (top.page ?? null) : null}
      onSelect={(page) => core.pushSheetPage(page)}
      search={<input aria-label="Find settings" />}
    >
      <p data-never-drawn="" />
    </SettingsSplit>
  );
}

// A root view that runs a controller and publishes it to the pages above (as the names root does).
let published: string | null = null;
const listeners = new Set<() => void>();
function publish(next: string | null) {
  published = next;
  listeners.forEach((l) => l());
}
function PublishingRoot() {
  useEffect(() => {
    publish('controller');
    return () => publish(null);
  }, []);
  return (
    <div data-view="names-root">
      <button type="button" data-root-control="">
        Register
      </button>
    </div>
  );
}
function ReadingPage() {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => published,
    () => null
  );
  return <p data-view="names-page" data-value={value ?? 'none'} />;
}

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

function Host() {
  const scene = useDesktopScene();
  return (
    <>
      <PageLinks />
      <main>
        <DesktopPageRegion scene={scene} />
      </main>
      <DesktopOverlayLayers scene={scene} />
    </>
  );
}

function api(): ShellCore {
  if (!shell) throw new Error('not mounted');
  return shell;
}
const q = (selector: string) => document.querySelector(selector);
const visible = (selector: string) => {
  const el = document.querySelector(selector);
  return el !== null && el.closest('[hidden]') === null;
};
async function run(fn: () => void) {
  await act(async () => {
    fn();
  });
}
/** A step that may go through the history: waits for its popstate (or a short while when there is none). */
async function step(fn: () => void) {
  await act(async () => {
    const settled = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      setTimeout(resolve, 50);
    });
    fn();
    await settled;
  });
}

beforeAll(() => {
  resetShellRoutes();
  for (const screen of ['portfolio', 'swap', 'transactions', 'discover'] as const) {
    registerShellRoute({ screen, kind: 'tab', parent: screen, component: View });
  }
  registerShellRoute({
    screen: 'token-detail',
    kind: 'pushed',
    parent: 'portfolio',
    component: TitledView,
  });
  registerShellRoute({
    screen: 'pns',
    kind: 'pushed',
    parent: 'discover',
    component: PublishingRoot,
    pages: { register: ReadingPage },
  });
  registerShellRoute({
    screen: 'receive',
    kind: 'sheet',
    parent: 'portfolio',
    component: View,
    pages: { share: View },
  });
  registerShellRoute({
    screen: 'send',
    kind: 'sheet',
    parent: 'portfolio',
    component: View,
    dirtyAware: true,
    pages: { review: View },
  });
  registerShellRoute({ screen: 'swap-review', kind: 'sheet', parent: 'swap', component: View });
  registerShellRoute({ screen: 'accounts', kind: 'sheet', parent: 'portfolio', component: View });
  registerShellRoute({
    screen: 'settings',
    kind: 'sheet',
    parent: 'accounts',
    component: SettingsRoot,
    pages: {
      appearance: View,
      network: View,
      contacts: PaneWithButton,
      'contact-edit': PaneWithButton,
    },
  });
});

beforeEach(async () => {
  window.history.replaceState(null, '', '/wallet/');
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.documentElement.setAttribute('data-interface', 'desktop');
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={registryConfig} interface="desktop">
        <Probe />
        <Host />
      </ShellProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  shell = null;
  document.documentElement.removeAttribute('data-motion');
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0, writable: true });
});

describe('the desktop host', () => {
  it('draws the tab root as the page with one h1 and no back link', () => {
    expect(visible('[data-view="portfolio"]')).toBe(true);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(q('h1')?.id).toBe('shell-title-root:portfolio');
    expect(q('[data-page-back]')).toBeNull();
    expect(q('[data-shell-tabs]')).not.toBeNull();
  });

  it('keeps the frames of a stack mounted and shows the pushed page with its own title', async () => {
    await run(() => api().push({ name: 'token-detail', token: 'pax' }));
    expect(visible('[data-view="token-detail"]')).toBe(true);
    expect(q('[data-view="portfolio"]')).not.toBeNull();
    expect(visible('[data-view="portfolio"]')).toBe(false);
    const h1s = Array.from(container.querySelectorAll('h1')).filter(
      (h) => h.closest('[hidden]') === null
    );
    expect(h1s.map((h) => h.textContent)).toEqual(['Own title']);
    expect(q('[data-page-back]')?.textContent).toContain('Wallet');
  });

  it('keeps the root view of a route mounted, hidden and inert under its pushed page', async () => {
    await run(() => api().switchTab('discover'));
    await run(() => api().push({ name: 'pns' }));
    await run(() => api().openOverlay('names-register'));
    await step(() => api().pop());
    await run(() => api().push({ name: 'pns', page: 'register' }));
    expect(visible('[data-view="names-page"]')).toBe(true);
    expect(q('[data-view="names-page"]')?.getAttribute('data-value')).toBe('controller');
    const rootView = q('[data-view="names-root"]');
    expect(rootView).not.toBeNull();
    expect(rootView?.closest('[hidden]')).not.toBeNull();
    expect(rootView?.closest('[inert]')).not.toBeNull();
    // Not reachable by Tab: the control sits in a hidden, inert frame.
    const control = q('[data-root-control]') as HTMLButtonElement;
    expect(control.closest('[hidden][inert]')).not.toBeNull();
  });

  it('switches the page with the tab', async () => {
    await run(() => api().switchTab('swap'));
    expect(visible('[data-view="swap"]')).toBe(true);
    expect(q('[data-view="portfolio"]')).toBeNull();
  });

  it('shows a dialog-form sheet in a dialog over the page and closes it', async () => {
    await run(() => api().openSheet({ name: 'receive' }));
    const dialog = q('[role="dialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Receive');
    expect(
      dialog?.querySelector('[data-shell-sheet="receive"] [data-view="receive"]')
    ).not.toBeNull();
    expect(visible('[data-view="portfolio"]')).toBe(true);
    await step(() => (q('[data-overlay-close]') as HTMLButtonElement).click());
    expect(q('[role="dialog"]')).toBeNull();
  });

  it('makes the sheet pages the pages of the dialog, with a back control', async () => {
    await run(() => api().openSheet({ name: 'receive' }));
    await run(() => api().pushSheetPage('share'));
    expect(visible('[data-page="share"]')).toBe(true);
    expect(q('[data-view="receive"][data-page=""]')).not.toBeNull();
    expect(visible('[data-view="receive"][data-page=""]')).toBe(false);
    await step(() =>
      (q('[data-overlay-header] button[aria-label="Back"]') as HTMLButtonElement).click()
    );
    expect(visible('[data-view="receive"][data-page=""]')).toBe(true);
  });

  it('presents send as a page with a back link that closes the sheet', async () => {
    await run(() => api().openSheet({ name: 'send' }));
    expect(q('[role="dialog"]')).toBeNull();
    expect(visible('[data-shell-sheet="send"] [data-view="send"]')).toBe(true);
    expect(visible('[data-view="portfolio"]')).toBe(false);
    await step(() => (q('[data-page-back]') as HTMLButtonElement).click());
    expect(visible('[data-view="portfolio"]')).toBe(true);
  });

  it('asks before a dirty page sheet closes and keeps it on Keep editing', async () => {
    await run(() => api().openSheet({ name: 'send' }));
    const sheetId = api().location.sheets[0][0].id;
    await run(() => api().setDirtyFor(sheetId, true));
    await step(() => (q('[data-page-back]') as HTMLButtonElement).click());
    expect(q('[role="alertdialog"] h2')?.textContent).toBe('Discard changes?');
    await step(() => (q('[role="alertdialog"] button:first-of-type') as HTMLButtonElement).click());
    expect(q('[role="alertdialog"]')).toBeNull();
    expect(api().location.sheets).toHaveLength(1);
    await step(() => (q('[data-page-back]') as HTMLButtonElement).click());
    await step(() => (q('[role="alertdialog"] button:last-of-type') as HTMLButtonElement).click());
    expect(api().location.sheets).toHaveLength(0);
  });

  it('opens accounts as a popover at its anchor, else as a dialog', async () => {
    await run(() => api().openSheet({ name: 'accounts' }));
    expect(q('[data-overlay="dialog"]')).not.toBeNull();
    await step(() => api().closeSheet());
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const remove = registerDesktopAnchor('accounts', { current: anchor });
    await run(() => api().openSheet({ name: 'accounts' }));
    expect(q('[data-overlay="popover"] [data-shell-popover="accounts"]')).not.toBeNull();
    expect(q('[data-overlay="dialog"]')).toBeNull();
    await run(() => {
      remove();
      anchor.remove();
    });
  });

  it('keeps an alertdialog open while a flow holds the shell', async () => {
    await run(() => api().switchTab('swap'));
    await run(() => api().openSheet({ name: 'swap-review' }));
    let release = () => undefined as void;
    await run(() => {
      release = api().hold('signing');
    });
    const escape = () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const layer = () =>
      document.querySelector('[role="alertdialog"] [data-shell-dialog="alertdialog"]');
    expect(layer()).not.toBeNull();
    expect(document.querySelector('[role="alertdialog"] [data-overlay-close]')).toBeNull();
    await step(escape);
    expect(layer()).not.toBeNull();
    await run(() => release());
    await step(escape);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(layer()).toBeNull();
  });

  it('lays settings out as the list beside the open pane', async () => {
    await run(() => api().openSheet({ name: 'settings' }));
    expect(q('[data-settings-split]')).not.toBeNull();
    expect(q('[data-settings-root] nav [data-settings-section="appearance"]')).not.toBeNull();
    expect(q('[data-never-drawn]')).toBeNull();
    expect(q('[data-settings-empty]')).not.toBeNull();
    expect(
      Array.from(container.querySelectorAll('h1')).filter((h) => !h.closest('[hidden]'))[0]
        ?.textContent
    ).toBe('Settings');
    await run(() => (q('[data-settings-section="network"]') as HTMLButtonElement).click());
    expect(visible('[data-shell-pane="settings"] [data-page="network"]')).toBe(true);
    expect(visible('[data-settings-root]')).toBe(true);
    expect(q('[data-shell-pane] h2')?.textContent).toBe('Settings');
    expect(q('[data-settings-split]')?.hasAttribute('data-pane-open')).toBe(true);
  });

  it('draws the pane title on the list title line and marks the return tab current without naming it as the page', async () => {
    expect(q('[data-page-link][aria-current="page"]')).not.toBeNull();
    await run(() => api().openSheet({ name: 'settings' }));
    await run(() => (q('[data-settings-section="network"]') as HTMLButtonElement).click());
    const listTitle = q('[data-settings-root] h1') as HTMLElement;
    const paneTitle = q('[data-shell-pane] h2') as HTMLElement;
    expect(listTitle.className).toBe(`flex-1 ${PAGE_HEADING}`);
    expect(paneTitle.className).toBe(`flex-1 ${PANE_HEADING}`);
    // The list column has a back link; the pane's narrow-only back link keeps its place at the split width.
    expect(q('[data-settings-root] [data-page-back]')).not.toBeNull();
    const paneBack = q('[data-shell-pane] [data-page-back]') as HTMLElement;
    expect(paneBack.className).toContain('lg:invisible');
    expect(paneBack.className).not.toContain('lg:hidden');
    expect(q('[data-page-link][aria-current="page"]')).toBeNull();
    expect(q('[data-page-link][aria-current="true"]')?.getAttribute('data-page-link')).toBe(
      'portfolio'
    );
    expect(
      Array.from(container.querySelectorAll('[data-page-link-underline]:not(.hidden)')).map(
        (underline) => underline.closest('[data-page-link]')?.getAttribute('data-page-link')
      )
    ).toEqual(['portfolio']);
  });

  it('lets Tab go from the list column into the top pane, and only a covered pane is inert', async () => {
    await run(() => api().openSheet({ name: 'settings' }));
    await run(() => api().pushSheetPage('contacts'));
    const pane = (page: string) =>
      q(`[data-pane-control="${page}"]`)?.closest('[data-shell-pane]') as HTMLElement | null;
    expect(pane('contacts')?.hasAttribute('inert')).toBe(false);
    expect(pane('contacts')?.closest('[hidden]')).toBeNull();
    let order = tabbable();
    const listLast = order.filter((el) => el.closest('[data-settings-root]')).pop();
    expect(listLast).toBeDefined();
    // The pane's back link is drawn only below the split width (`lg:hidden`); jsdom has no layout, so it is skipped here.
    const next = order
      .slice(order.indexOf(listLast!) + 1)
      .filter((el) => !el.matches('[data-page-back]'));
    expect(next[0]).toBe(q('[data-pane-control="contacts"]'));
    await run(() => api().pushSheetPage('contact-edit'));
    expect(pane('contacts')?.hasAttribute('inert')).toBe(true);
    // A covered pane is never drawn while it is inert: a visible control Tab cannot reach is a trap for the eye.
    expect(pane('contacts')?.closest('[hidden]')).not.toBeNull();
    expect(pane('contact-edit')?.hasAttribute('inert')).toBe(false);
    expect(pane('contact-edit')?.closest('[hidden]')).toBeNull();
    order = tabbable();
    expect(order).toContain(q('[data-pane-control="contact-edit"]'));
    expect(order).not.toContain(q('[data-pane-control="contacts"]'));
  });
});

async function desktopBackRestoresWalletScrollAndOpener() {
  await run(() => document.documentElement.setAttribute('data-motion', 'reduced'));
  const opener = q('[data-open-token]') as HTMLButtonElement;
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 640, writable: true });
  await run(() => {
    window.dispatchEvent(new Event('scroll'));
    opener.focus();
    opener.click();
  });
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
  expect(document.activeElement).toBe(q('[data-shell-page="token-detail"] h1'));
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0, writable: true });
  await run(() => window.dispatchEvent(new Event('scroll')));
  await step(() => (q('[data-page-back]') as HTMLButtonElement).click());
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' });
  expect(document.activeElement).toBe(opener);
  expect(opener.closest('[hidden], [inert]')).toBeNull();
}
it(desktopBackRestoresWalletScrollAndOpener.name, desktopBackRestoresWalletScrollAndOpener);

async function desktopPageChangesEnterAndTabChangesStayInstant() {
  await run(() => (q('[data-open-token]') as HTMLButtonElement).click());
  const region = q('[data-desktop-page-region]') as HTMLElement;
  expect(region.classList.contains(PAGE_ENTER)).toBe(true);
  expect(container.querySelector('style')?.textContent).toContain('translateY(var(--space-1))');
  await step(() => api().pop());
  expect(region.classList.contains(PAGE_ENTER)).toBe(true);
  await run(() => api().switchTab('swap'));
  expect(region.classList.contains(PAGE_ENTER)).toBe(false);
}
it(
  desktopPageChangesEnterAndTabChangesStayInstant.name,
  desktopPageChangesEnterAndTabChangesStayInstant
);

async function desktopReducedMotionRemovesPageAnimationAndFocusesImmediately() {
  await run(() => (q('[data-open-token]') as HTMLButtonElement).click());
  expect(q('[data-desktop-page-region]')?.classList.contains(PAGE_ENTER)).toBe(true);
  await run(() => document.documentElement.setAttribute('data-motion', 'reduced'));
  expect(q('[data-desktop-page-region]')?.classList.contains(PAGE_ENTER)).toBe(false);
  await step(() => api().pop());
  expect(q('[data-desktop-page-region]')?.classList.contains(PAGE_ENTER)).toBe(false);
  expect(document.activeElement).toBe(q('[data-open-token]'));
}
it(
  desktopReducedMotionRemovesPageAnimationAndFocusesImmediately.name,
  desktopReducedMotionRemovesPageAnimationAndFocusesImmediately
);

async function desktopSettingsHasOneTabStopBetweenSearchAndPane() {
  await run(() => api().openSheet({ name: 'settings' }));
  await run(() => api().pushSheetPage('network'));
  const search = q('[aria-label="Find settings"]') as HTMLInputElement;
  const sections = Array.from(
    container.querySelectorAll<HTMLButtonElement>('[data-settings-section]')
  );
  expect(sections.map((section) => section.tabIndex)).toEqual([-1, 0]);
  const order = tabbable();
  expect(order[order.indexOf(search) + 1]).toBe(sections[1]);
  expect(order.filter((control) => control.matches('[data-settings-section]'))).toEqual([
    sections[1],
  ]);
}
it(
  desktopSettingsHasOneTabStopBetweenSearchAndPane.name,
  desktopSettingsHasOneTabStopBetweenSearchAndPane
);
