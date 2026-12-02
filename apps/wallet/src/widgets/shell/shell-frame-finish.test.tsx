// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useEffect, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ShellApi, ShellCore } from './context';
import { OPEN_CONFIG } from './navigator';
import { Frame } from './ShellFrame';
import { ShellPinnedActions } from './ShellPinnedActions';
import { ShellProvider } from './ShellProvider';
import { registerShellRoute, resetShellRoutes } from './registerShellRoute';
import { keyboardInset } from './useKeyboardInset';
import { useShell, useShellCore, useShellHolds } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let core: ShellCore;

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
  resetShellRoutes();
  document.documentElement.removeAttribute('data-interface');
});

function Probe() {
  const shell = useShellCore();
  useLayoutEffect(() => {
    core = shell;
  });
  const frame = shell.location.stacks.portfolio[0];
  return (
    <Frame
      frame={frame}
      kind="tab-root"
      isTop
      topSurface
      sheetId={null}
      header={{ variant: 'root-account', hidden: true }}
    />
  );
}

function ActionPage() {
  return (
    <>
      <div className="px-4">
        <p>Wallet balance</p>
      </div>
      <ShellPinnedActions>
        <button type="button">Continue</button>
      </ShellPinnedActions>
    </>
  );
}

async function pinnedBandUsesOneGutterAndAnOpaquePageFade() {
  registerShellRoute({
    screen: 'portfolio',
    kind: 'tab',
    parent: 'portfolio',
    component: ActionPage,
  });
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone">
        <Probe />
      </ShellProvider>
    )
  );
  const band = container.querySelector<HTMLElement>('[data-shell-pinned]')!;
  const actions = band.querySelector<HTMLElement>('[data-pinned-actions]')!;
  expect(band.style.paddingInline).toBe('');
  expect(actions.classList.contains('px-4')).toBe(true);
  expect(actions.classList.contains('bg-pax-page')).toBe(true);
  expect(actions.classList.contains('before:h-6')).toBe(true);
  expect(actions.className).toContain(
    'before:bg-[linear-gradient(to_bottom,transparent,var(--color-surface-page))]'
  );
  expect(container.querySelector('[data-shell-frame]')!.classList.contains('bg-pax-page')).toBe(
    true
  );
  expect(band.style.bottom).toBe('calc(var(--shell-tabbar-h) + var(--space-4))');
  await act(async () => core.setTabBarHidden('flow', true));
  expect(band.style.bottom).toBe('calc(var(--safe-area-bottom) + var(--space-4))');
}

async function standaloneBandUsesOneGutterAndPageFade() {
  await act(async () =>
    root.render(
      <ShellPinnedActions>
        <button type="button">Continue</button>
      </ShellPinnedActions>
    )
  );
  const band = container.querySelector<HTMLElement>('[data-pinned-mode="page"]')!;
  expect(band.style.paddingInline).toBe('');
  const actions = band.querySelector<HTMLElement>('[data-pinned-actions]')!;
  expect(actions.classList.contains('px-4')).toBe(true);
  expect(actions.classList.contains('bg-pax-page')).toBe(true);
  expect(actions.classList.contains('before:h-6')).toBe(true);
  expect(container.querySelector('[data-shell-pinned-spacer]')).not.toBeNull();
}

async function desktopActionsStayInFlow() {
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="desktop">
        <ShellPinnedActions>
          <button type="button">Continue</button>
        </ShellPinnedActions>
      </ShellProvider>
    )
  );
  const band = container.querySelector<HTMLElement>('[data-shell-pinned]')!;
  expect(band.dataset.pinnedMode).toBe('flow');
  expect(band.style.position).toBe('');
  expect(band.querySelector('[data-pinned-actions]')!.classList.contains('before:h-6')).toBe(false);
}

async function shellEffectTakesItsHoldOnceAndReadsCurrentHolds() {
  let taken = 0;
  let released = 0;
  let api: ShellApi | undefined;
  let reasons: readonly string[] = [];
  const objects = new Set<ShellApi>();
  function HeldPage() {
    const shell = useShell();
    reasons = useShellHolds();
    api = shell;
    objects.add(shell);
    useEffect(() => {
      taken += 1;
      const release = shell.hold('amount');
      return () => {
        released += 1;
        release();
      };
    }, [shell]);
    return null;
  }
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone">
        <Probe />
        <HeldPage />
      </ShellProvider>
    )
  );
  expect(taken).toBe(1);
  expect(released).toBe(0);
  expect(reasons).toEqual(['amount']);
  expect(api!.holds).toEqual(['amount']);
  const hold = api!.hold;
  let releaseOther = () => {};
  await act(async () => {
    releaseOther = core.hold('other');
  });
  expect(taken).toBe(1);
  expect(released).toBe(0);
  expect(objects.size).toBe(1);
  expect(api!.hold).toBe(hold);
  expect(reasons).toEqual(['amount', 'other']);
  expect(api!.holds).toEqual(['amount', 'other']);
  await act(async () => releaseOther());
  expect(reasons).toEqual(['amount']);
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone">
        <Probe />
      </ShellProvider>
    )
  );
  expect(released).toBe(1);
  expect(core.holds).toEqual([]);
}

function keyboardInsetRequiresAnUnzoomedEditableViewport() {
  expect(keyboardInset(844, 544, 0, 1.5, true)).toBe(0);
  expect(keyboardInset(844, 544, 0, 1, false)).toBe(0);
  expect(keyboardInset(844, 544, 0, 1, true)).toBe(300);
  expect(keyboardInset(844, 500, 44, 1.005, true)).toBe(300);
  expect(keyboardInset(844, 544, 0, 0.98, true)).toBe(0);
}

function pinnedPlacementUsesSpacingTokens() {
  const source = readFileSync(join(__dirname, 'useShell.ts'), 'utf8');
  const placement = source.slice(source.indexOf('export function usePinnedPlacement'));
  expect(placement).not.toMatch(/\d+(?:\.\d+)?px/);
  expect(placement).toContain('CHROME.gap');
  expect(placement).toContain('CHROME.gutter');
}

it(pinnedBandUsesOneGutterAndAnOpaquePageFade.name, pinnedBandUsesOneGutterAndAnOpaquePageFade);
it(standaloneBandUsesOneGutterAndPageFade.name, standaloneBandUsesOneGutterAndPageFade);
it(desktopActionsStayInFlow.name, desktopActionsStayInFlow);
it(
  shellEffectTakesItsHoldOnceAndReadsCurrentHolds.name,
  shellEffectTakesItsHoldOnceAndReadsCurrentHolds
);
it(
  keyboardInsetRequiresAnUnzoomedEditableViewport.name,
  keyboardInsetRequiresAnUnzoomedEditableViewport
);
it(pinnedPlacementUsesSpacingTokens.name, pinnedPlacementUsesSpacingTokens);
