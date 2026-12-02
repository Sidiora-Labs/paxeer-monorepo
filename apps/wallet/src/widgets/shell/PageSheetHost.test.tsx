// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MotionConfig, visualElementStore } from 'framer-motion';
import type { ShellCore } from './context';
import { OPEN_CONFIG, topFrame } from './navigator';
import { PageSheetHost, contentHeight, useTopFrameHeight } from './PageSheetHost';
import { ShellProvider } from './ShellProvider';
import { surfaceTokens } from '@/theme/tokens';
import { ShellPinnedActions } from './ShellPinnedActions';
import { registerShellRoute, resetShellRoutes } from './registerShellRoute';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom lays nothing out: an element states its height through `data-h`.
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.h ?? 0);
    },
  });
});
afterAll(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original);
});

const CONTENT = 300;
const GUTTERS = 32;

let root: Root | null = null;
let container: HTMLDivElement;
let measured: number | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  measured = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  resetShellRoutes();
  container.remove();
  document.documentElement.style.removeProperty('--shell-keyboard-inset');
});

/** A fitted sheet's top frame: content of 300 and a bottom padding that makes room for the band. */
function FittedSheet({ pinned, padding }: { pinned: number; padding: number }) {
  const sheet = useRef<HTMLDivElement | null>(null);
  measured = useTopFrameHeight(sheet, 'top', true, pinned);
  return (
    <div ref={sheet}>
      <div data-frame-id="top">
        <div data-shell-frame="" style={{ paddingBottom: `${padding}px` }}>
          <div data-h={String(CONTENT)} />
        </div>
      </div>
    </div>
  );
}

async function render(pinned: number, padding: number) {
  root ??= createRoot(container);
  await act(async () => root!.render(<FittedSheet pinned={pinned} padding={padding} />));
}

describe('fitted page sheet', () => {
  it('fitted_sheet_counts_a_pinned_band_that_reports_after_mount', async () => {
    await render(0, 0);
    expect(measured).toBe(CONTENT);
    const band = 64;
    await render(band, band + GUTTERS);
    expect(measured).toBe(CONTENT + band + GUTTERS);
  });

  it('fitted_sheet_measures_again_when_the_frame_padding_changes_alone', async () => {
    await render(0, 0);
    const frame = container.querySelector<HTMLElement>('[data-shell-frame]')!;
    await act(async () => {
      frame.style.paddingBottom = '120px';
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(measured).toBe(CONTENT + 120);
  });

  it('content_height_skips_children_out_of_flow', () => {
    const frame = document.createElement('div');
    frame.style.paddingTop = '10px';
    const inFlow = document.createElement('div');
    inFlow.dataset.h = '200';
    const fixed = document.createElement('div');
    fixed.dataset.h = '80';
    fixed.style.position = 'fixed';
    frame.append(inFlow, fixed);
    document.body.appendChild(frame);
    expect(contentHeight(frame)).toBe(210);
    frame.remove();
  });
});

let shell: ShellCore;
function SheetProbe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return <PageSheetHost />;
}

async function mountSheets() {
  window.history.replaceState(null, '', '/wallet/');
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <MotionConfig reducedMotion="always">
        <ShellProvider config={OPEN_CONFIG} interface="phone">
          <SheetProbe />
        </ShellProvider>
      </MotionConfig>
    )
  );
}

async function heldSheetControlsStayDisabled() {
  await mountSheets();
  await act(async () => shell.openSheet({ name: 'send' }));
  let release = () => {};
  await act(async () => {
    release = shell.hold('send');
  });
  const previous = shell.location;
  const close = container.querySelector<HTMLButtonElement>('[data-shell-close]')!;
  expect(close.disabled).toBe(true);
  expect(close.getAttribute('aria-disabled')).toBe('true');
  expect(close.style.opacity).toBe('0.4');
  await act(async () => close.click());
  await act(async () => container.querySelector<HTMLElement>('[data-shell-scrim]')!.click());
  expect(shell.location).toBe(previous);
  await act(async () => release());
  expect(close.disabled).toBe(false);
  expect(close.getAttribute('aria-disabled')).toBe('false');
  await act(async () => shell.pushSheetPage('to'));
  const back = container.querySelector<HTMLButtonElement>('[data-shell-back]')!;
  let backCalls = 0;
  await act(async () => {
    shell.setHeaderFor(topFrame(shell.location).id, {
      variant: 'sheet-pushed',
      onBack: () => {
        backCalls += 1;
        return true;
      },
    });
    release = shell.hold('send');
  });
  const pushed = shell.location;
  expect(back.disabled).toBe(true);
  expect(back.getAttribute('aria-disabled')).toBe('true');
  expect(back.style.opacity).toBe('0.4');
  await act(async () => back.click());
  expect(backCalls).toBe(0);
  expect(shell.location).toBe(pushed);
  await act(async () => release());
  await act(async () => back.click());
  expect(backCalls).toBe(1);
}

async function reducedMotionKeepsSheetDragging() {
  await mountSheets();
  await act(async () => shell.openSheet({ name: 'receive' }));
  const sheet = container.querySelector<HTMLElement>('[data-shell-sheet]')!;
  const props = visualElementStore.get(sheet)!.getProps();
  expect(props.drag).toBe('y');
  expect(props.animate).toMatchObject({ transition: { duration: 0 } });
  let release = () => {};
  await act(async () => {
    release = shell.hold('receive');
  });
  expect(visualElementStore.get(sheet)!.getProps().drag).toBe(false);
  await act(async () => release());
  expect(visualElementStore.get(sheet)!.getProps().drag).toBe('y');
}

async function fittedSheetLiftsAndCapsAboveKeyboard() {
  function ReceiveForm() {
    return (
      <>
        <label>
          Amount
          <input name="amount" />
        </label>
        <ShellPinnedActions>
          <button type="button">Continue</button>
        </ShellPinnedActions>
      </>
    );
  }
  registerShellRoute({
    screen: 'receive',
    kind: 'sheet',
    parent: 'portfolio',
    component: ReceiveForm,
  });
  await mountSheets();
  await act(async () => shell.openSheet({ name: 'receive' }));
  await act(async () => shell.setTabBarHidden('keyboard', true));
  document.documentElement.style.setProperty('--shell-keyboard-inset', '300px');
  const sheet = container.querySelector<HTMLElement>('[data-shell-sheet]')!;
  expect(sheet.dataset.shellSheetSize).toBe('fit');
  expect(sheet.style.bottom).toBe('var(--shell-keyboard-inset, 0px)');
  expect(sheet.style.maxHeight).toContain('100dvh - var(--shell-keyboard-inset, 0px)');
  expect(sheet.style.maxHeight).toContain('max(');
  const band = sheet.querySelector<HTMLElement>('[data-shell-pinned]')!;
  expect(band.style.position).toBe('absolute');
  expect(band.style.bottom).toBe('var(--space-2)');
  const frame = sheet.querySelector<HTMLElement>('[data-shell-frame]')!;
  expect(frame.style.paddingBottom).toContain('calc(0px +');
  expect(frame.style.paddingBottom).not.toContain('--shell-keyboard-inset');
  await act(async () => shell.setTabBarHidden('keyboard', false));
  expect(sheet.style.bottom).toBe('0px');
}

it(heldSheetControlsStayDisabled.name, heldSheetControlsStayDisabled);
it(reducedMotionKeepsSheetDragging.name, reducedMotionKeepsSheetDragging);
it(fittedSheetLiftsAndCapsAboveKeyboard.name, fittedSheetLiftsAndCapsAboveKeyboard);

async function fullHeightSheetsKeepTheSafeTopGap() {
  await mountSheets();
  for (const name of ['settings', 'send'] as const) {
    await act(async () => shell.openSheet({ name }));
    const sheets = container.querySelectorAll<HTMLElement>('[data-shell-sheet]');
    const sheet = sheets[sheets.length - 1];
    expect(sheet.dataset.shellSheetSize).toBe('full');
    expect(sheet.style.height).toBe('var(--size-sheet-large)');
    expect(surfaceTokens['--size-sheet-large']).toBe(
      'calc(100dvh - max(var(--safe-area-top), 1rem))'
    );
    expect(
      sheet.querySelector('[data-shell-frame]')!.classList.contains('bg-pax-raised-sheet')
    ).toBe(true);
  }
}

async function fittedSheetBandUsesTheRaisedSurfaceAndOneGutter() {
  function ReceiveActions() {
    return (
      <ShellPinnedActions>
        <button type="button">Continue</button>
      </ShellPinnedActions>
    );
  }
  registerShellRoute({
    screen: 'receive',
    kind: 'sheet',
    parent: 'portfolio',
    component: ReceiveActions,
  });
  await mountSheets();
  await act(async () => shell.openSheet({ name: 'receive' }));
  const band = container.querySelector<HTMLElement>('[data-shell-pinned]')!;
  const actions = band.querySelector<HTMLElement>('[data-pinned-actions]')!;
  expect(band.style.paddingInline).toBe('');
  expect(actions.classList.contains('px-4')).toBe(true);
  expect(actions.classList.contains('bg-pax-raised-sheet')).toBe(true);
  expect(actions.className).toContain(
    'before:bg-[linear-gradient(to_bottom,transparent,var(--color-raised-sheet))]'
  );
  expect(actions.classList.contains('before:h-6')).toBe(true);
}

it(fullHeightSheetsKeepTheSafeTopGap.name, fullHeightSheetsKeepTheSafeTopGap);
it(
  fittedSheetBandUsesTheRaisedSurfaceAndOneGutter.name,
  fittedSheetBandUsesTheRaisedSurfaceAndOneGutter
);
