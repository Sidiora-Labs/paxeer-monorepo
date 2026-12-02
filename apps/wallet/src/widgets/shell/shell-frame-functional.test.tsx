// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ShellCore } from './context';
import { OPEN_CONFIG } from './navigator';
import { Frame } from './ShellFrame';
import { ShellPinnedActions } from './ShellPinnedActions';
import { ShellProvider } from './ShellProvider';
import { keyboardInset } from './useKeyboardInset';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let shell: ShellCore;

function Frames() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  const stack = core.location.stacks[core.location.tab];
  return (
    <div data-shell-tab="portfolio">
      {stack.map((frame, index) => (
        <Frame
          key={frame.id}
          frame={frame}
          kind={index === 0 ? 'tab-root' : 'pushed'}
          isTop={index === stack.length - 1}
          topSurface={index === stack.length - 1}
          sheetId={null}
          header={{ variant: 'root-account', hidden: true }}
          before={
            <ShellPinnedActions>
              <button type="button">Continue</button>
            </ShellPinnedActions>
          }
        />
      ))}
    </div>
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'phone');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.style.removeProperty('--shell-keyboard-inset');
  document.documentElement.removeAttribute('data-interface');
});

async function mount() {
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone">
        <Frames />
      </ShellProvider>
    )
  );
}

async function swipeBackgroundInheritsStackVisibility() {
  await mount();
  await act(async () => shell.push({ name: 'token-detail', token: 'pax' }));
  const stack = container.querySelector<HTMLElement>('[data-shell-tab]')!;
  const beneath = stack.querySelector<HTMLElement>('[data-frame-id]')!;
  stack.setAttribute('data-shell-dragging', '');
  expect(beneath.style.visibility).toBe('');
  expect(window.getComputedStyle(beneath).visibility).toBe('visible');
  expect(beneath.hasAttribute('inert')).toBe(true);
  expect(beneath.getAttribute('aria-hidden')).toBe('true');
}

async function keyboardClearanceIncludesInsetBandAndGap() {
  await mount();
  await act(async () => {
    shell.setPinnedFor('root:portfolio', 64);
    shell.setTabBarHidden('keyboard', true);
  });
  document.documentElement.style.setProperty('--shell-keyboard-inset', '300px');
  const frame = container.querySelector<HTMLElement>('[data-shell-frame]')!;
  expect(document.documentElement.style.getPropertyValue('--shell-keyboard-inset')).toBe('300px');
  expect(frame.style.paddingBottom).toBe(
    'calc(var(--shell-keyboard-inset, 0px) + 64px + var(--space-2))'
  );
  const band = container.querySelector<HTMLElement>('[data-pinned-mode="shell"]')!;
  expect(band.style.bottom).toBe('calc(var(--shell-keyboard-inset, 0px) + var(--space-2))');
  expect(band.style.transition).toContain('var(--motion-keyboard)');
  await act(async () => shell.setTabBarHidden('keyboard', false));
  expect(frame.style.paddingBottom).toContain('var(--shell-tabbar-h)');
  expect(band.style.bottom).toBe('calc(var(--shell-tabbar-h) + var(--space-4))');
}

async function coveredPinnedBandStaysOutOfReach() {
  await mount();
  await act(async () => shell.push({ name: 'token-detail', token: 'pax' }));
  const bands = container.querySelectorAll<HTMLElement>('[data-pinned-mode="shell"]');
  expect(bands).toHaveLength(2);
  expect(bands[0].style.visibility).toBe('hidden');
  expect(bands[0].getAttribute('aria-hidden')).toBe('true');
  expect(bands[1].style.visibility).toBe('visible');
}

function keyboardInsetAccountsForViewportPanning() {
  expect(keyboardInset(844, 544, 0)).toBe(300);
  expect(keyboardInset(844, 500, 44)).toBe(300);
  expect(keyboardInset(844, 844, 0)).toBe(0);
  expect(keyboardInset(844, 900, 0)).toBe(0);
}

it(swipeBackgroundInheritsStackVisibility.name, swipeBackgroundInheritsStackVisibility);
it(keyboardClearanceIncludesInsetBandAndGap.name, keyboardClearanceIncludesInsetBandAndGap);
it(coveredPinnedBandStaysOutOfReach.name, coveredPinnedBandStaysOutOfReach);
it(keyboardInsetAccountsForViewportPanning.name, keyboardInsetAccountsForViewportPanning);
