// @vitest-environment jsdom
import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { announcementRepository } from '@/platform/storage/repositories';
import { TokenActions } from '@/widgets/tokenDetail/TokenActions';
import type { ShellCore } from '@/widgets/shell/context';
import { ShellLayout } from '@/widgets/shell/ShellLayout';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { topFrame, topRoute } from '@/widgets/shell/navigator';
import { registerShellRoute, resetShellRoutes } from '@/widgets/shell/registerShellRoute';
import { useShellCore, useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { parseRouteUrl, type ShellRoute } from '.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

function DraftConsumer({ route }: { route: ShellRoute }) {
  const [value, setValue] = useState('');
  const core = useShellCore();
  const adapters = useViewAdapters();
  useShellHeader(
    {
      variant:
        route.name === 'send'
          ? 'sheet-root'
          : route.name === 'token-detail' || route.name === 'pns'
            ? 'pushed'
            : 'root-account',
      title: route.name,
    },
    [route.name]
  );
  return (
    <>
      <label>
        Amount
        <input value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <button data-open-token="" onClick={() => core.push({ name: 'token-detail', token: 'pax' })}>
        PAX
      </button>
      {route.name === 'token-detail' && (
        <TokenActions tokenId={route.token} onNavigate={adapters.onNavigate} />
      )}
    </>
  );
}

function api(): ShellCore {
  if (!shell) throw new Error('The shell has not mounted');
  return shell;
}

async function mount(iface: 'phone' | 'desktop' = 'phone') {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <LocaleProvider>
        <MotionConfig reducedMotion="always">
          <ShellProvider interface={iface}>
            <ShellLayout account={{ name: 'Wallet', onPress() {} }} />
            <Probe />
          </ShellProvider>
        </MotionConfig>
      </LocaleProvider>
    );
  });
  await paint();
}

async function paint() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

async function historyStep(action: () => void) {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    action();
    await popped;
  });
  await paint();
}

function currentFrame(): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `[data-frame-id="${topFrame(api().location).id}"]`
  );
  if (!element) throw new Error('The current frame is not mounted');
  return element;
}

function element<T extends HTMLElement>(selector: string): T {
  const result = container.querySelector<T>(selector);
  if (!result) throw new Error(`The control ${selector} is not mounted`);
  return result;
}

function pointer(target: EventTarget, type: string, x: number, y = 100) {
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'phone');
  document.documentElement.setAttribute('data-platform', 'ios');
  announcementRepository.write('1.2.0');
  resetShellRoutes();
  registerShellRoute({
    screen: 'portfolio',
    kind: 'tab',
    parent: 'portfolio',
    component: DraftConsumer,
  });
  registerShellRoute({ screen: 'swap', kind: 'tab', parent: 'swap', component: DraftConsumer });
  registerShellRoute({
    screen: 'pns',
    kind: 'pushed',
    parent: 'discover',
    component: DraftConsumer,
  });
  registerShellRoute({
    screen: 'token-detail',
    kind: 'pushed',
    parent: 'portfolio',
    component: DraftConsumer,
  });
  registerShellRoute({
    screen: 'send',
    kind: 'sheet',
    parent: 'portfolio',
    component: DraftConsumer,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  shell = null;
  container.remove();
  resetShellRoutes();
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-platform');
  window.history.replaceState(null, '', '/wallet/');
});

async function visitedTabsKeepTheirDraftAndFrameScroll() {
  await mount();
  await act(async () => api().switchTab('swap'));
  await act(async () => api().push({ name: 'pns' }));
  const frame = currentFrame();
  const input = frame.querySelector('input')!;
  const scroll = frame.querySelector<HTMLElement>('[data-shell-frame]')!;
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(input, '12.5');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    scroll.scrollTop = 300;
    scroll.dispatchEvent(new Event('scroll'));
  });
  await act(async () => api().switchTab('portfolio'));
  const inactive = element('[data-shell-tab="swap"]');
  expect(inactive.hidden).toBe(true);
  expect(inactive.hasAttribute('inert')).toBe(true);
  expect(inactive.getAttribute('aria-hidden')).toBe('true');
  expect(input.isConnected).toBe(true);
  await act(async () => api().switchTab('swap'));
  expect(currentFrame()).toBe(frame);
  expect(currentFrame().querySelector('input')).toBe(input);
  expect(input.value).toBe('12.5');
  expect(scroll.scrollTop).toBe(300);
  expect(inactive.hidden).toBe(false);
  expect(inactive.hasAttribute('inert')).toBe(false);
}

async function backRestoresTheRowAndSheetOpenerFocus() {
  await mount();
  const row = currentFrame().querySelector<HTMLButtonElement>('[data-open-token]')!;
  row.focus();
  await act(async () => row.click());
  await paint();
  expect(document.activeElement?.tagName).toBe('H1');
  await historyStep(() => api().pop());
  expect(document.activeElement).toBe(row);
  await act(async () => api().openSheet({ name: 'send' }));
  await paint();
  await historyStep(() => api().closeSheet());
  expect(document.activeElement).toBe(row);
}

async function backUsesTheHeadingWhenTheOpenerIsGone() {
  await mount();
  const row = currentFrame().querySelector<HTMLButtonElement>('[data-open-token]')!;
  row.focus();
  await act(async () => row.click());
  row.remove();
  await historyStep(() => api().pop());
  expect(document.activeElement?.id).toBe('shell-title-root:portfolio');
}

async function heldControlsAreDisabledAndEscapeKeepsTheFlow() {
  await mount();
  await act(async () => api().openSheet({ name: 'send' }));
  let release: () => void = () => undefined;
  await act(async () => {
    release = api().hold('send');
  });
  const close = element<HTMLButtonElement>('[data-shell-close]');
  const before = api().location;
  expect(close.getAttribute('aria-disabled')).toBe('true');
  expect(close.style.opacity).toBe('0.4');
  await act(async () => {
    close.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(api().location).toEqual(before);
  await historyStep(() => window.history.back());
  expect(api().location).toEqual(before);
  await act(async () => release());
  expect(close.getAttribute('aria-disabled')).toBe('false');
  expect(close.style.opacity).toBe('');
  await historyStep(() => close.click());
  expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  await act(async () => {
    release = api().hold('swap');
  });
  const back = element<HTMLButtonElement>(
    '[data-shell-tab="portfolio"] [data-shell-layer="top"] [data-shell-back]'
  );
  expect(back.getAttribute('aria-disabled')).toBe('true');
  const tab = element<HTMLButtonElement>('[data-tab="swap"]');
  expect(tab.getAttribute('aria-disabled')).toBe('true');
  await act(async () => tab.click());
  expect(api().location.tab).toBe('portfolio');
  expect(container.querySelector('[data-shell-edge]')).toBeNull();
  await act(async () => release());
}

async function iosBackSwipeWorksWithReducedMotionAndShowsThePageBeneath() {
  await mount();
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  await paint();
  const edge = element('[data-shell-edge]');
  const stack = element('[data-shell-tab="portfolio"]');
  const beneath = element('[data-shell-layer="beneath"] [data-frame-id]');
  expect(beneath.style.visibility).toBe('');
  expect(beneath.style.transition).toBe('');
  await act(async () => pointer(edge, 'pointerdown', 0));
  expect(stack.hasAttribute('data-shell-dragging')).toBe(true);
  expect(window.getComputedStyle(beneath).visibility).toBe('visible');
  await act(async () => pointer(window, 'pointermove', window.innerWidth * 0.6));
  await historyStep(() => pointer(window, 'pointerup', window.innerWidth * 0.6));
  expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
  expect(stack.hasAttribute('data-shell-dragging')).toBe(false);
}

async function cancelledBackSwipeKeepsThePage() {
  await mount();
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  const before = api().location;
  const edge = element('[data-shell-edge]');
  await act(async () => {
    pointer(edge, 'pointerdown', 0);
    pointer(window, 'pointermove', window.innerWidth * 0.2);
    pointer(window, 'pointercancel', window.innerWidth * 0.2);
  });
  expect(api().location).toEqual(before);
  expect(element('[data-shell-tab="portfolio"]').hasAttribute('data-shell-dragging')).toBe(false);
}

async function androidAndDesktopPagesHaveNoEdgeZone() {
  document.documentElement.setAttribute('data-platform', 'android');
  await mount();
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  expect(container.querySelector('[data-shell-edge]')).toBeNull();
  await act(async () => root?.unmount());
  root = null;
  document.documentElement.setAttribute('data-platform', 'ios');
  window.history.replaceState(null, '', '/wallet/');
  await mount('desktop');
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  expect(container.querySelector('[data-shell-edge]')).toBeNull();
}

async function tokenSwapActionCarriesTheContractInItsAddress() {
  await mount();
  await act(async () =>
    api().push({ name: 'token-detail', token: 'pax', symbol: 'Wrapped PAX 2' })
  );
  const swap = Array.from(currentFrame().querySelectorAll('button')).find(
    (button) => button.textContent === 'Swap'
  );
  expect(swap).toBeDefined();
  await act(async () => swap!.click());
  expect(topRoute(api().location)).toEqual({ name: 'swap', token: 'pax' });
  expect(parseRouteUrl(window.location.href)).toEqual({
    ok: true,
    value: { name: 'swap', token: 'pax' },
  });
}

test(visitedTabsKeepTheirDraftAndFrameScroll.name, visitedTabsKeepTheirDraftAndFrameScroll);
test(backRestoresTheRowAndSheetOpenerFocus.name, backRestoresTheRowAndSheetOpenerFocus);
test(backUsesTheHeadingWhenTheOpenerIsGone.name, backUsesTheHeadingWhenTheOpenerIsGone);
test(
  heldControlsAreDisabledAndEscapeKeepsTheFlow.name,
  heldControlsAreDisabledAndEscapeKeepsTheFlow
);
test(
  iosBackSwipeWorksWithReducedMotionAndShowsThePageBeneath.name,
  iosBackSwipeWorksWithReducedMotionAndShowsThePageBeneath
);
test(cancelledBackSwipeKeepsThePage.name, cancelledBackSwipeKeepsThePage);
test(androidAndDesktopPagesHaveNoEdgeZone.name, androidAndDesktopPagesHaveNoEdgeZone);
test(
  tokenSwapActionCarriesTheContractInItsAddress.name,
  tokenSwapActionCarriesTheContractInItsAddress
);
