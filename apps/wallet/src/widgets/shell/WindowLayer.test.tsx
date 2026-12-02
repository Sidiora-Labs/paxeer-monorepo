// @vitest-environment jsdom
import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellCore } from './context';
import { registryConfig } from './registerShellRoute';
import { ShellProvider } from './ShellProvider';
import { useShellCore } from './useShell';
import { WINDOW_LAYER_HOLD, WindowLayer } from './WindowLayer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;
let setOpen: (open: boolean) => void = () => undefined;
let setSecond: (open: boolean) => void = () => undefined;
const onClose = vi.fn();

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

function Frame() {
  const [open, set] = useState(false);
  const [second, set2] = useState(false);
  setOpen = set;
  setSecond = set2;
  return (
    <div data-shell-root="" data-shell-desktop="">
      <header data-desktop-header="full" />
      <main data-shell-main="" tabIndex={-1}>
        <button type="button" data-opener="" onClick={() => set(true)}>
          Add wallet
        </button>
      </main>
      <footer data-desktop-footer="full" />
      <div data-overlay-host="" />
      <WindowLayer open={open} onClose={onClose} label="Create wallet">
        <input data-first="" />
        <button type="button" data-last="">
          Continue
        </button>
        <div ref={(element) => element?.setAttribute('inert', '')}>
          <button type="button" data-inert-control="">
            Hidden step
          </button>
        </div>
      </WindowLayer>
      <WindowLayer open={second} onClose={() => undefined} label="Second">
        <p data-second="" />
      </WindowLayer>
    </div>
  );
}

const frame = () => document.querySelector<HTMLElement>('[data-shell-main]')!;
const parts = () => Array.from(document.querySelectorAll<HTMLElement>('[data-shell-desktop] > *'));
const hiddenParts = () =>
  parts()
    .filter((el) => el.hidden && el.hasAttribute('inert'))
    .map((el) => el.tagName.toLowerCase());
const layer = () => document.querySelector<HTMLElement>('[data-window-layer]');
const key = (k: string, shiftKey = false) =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true })
    );
  });

beforeEach(async () => {
  onClose.mockReset();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  document.documentElement.setAttribute('data-interface', 'desktop');
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={registryConfig} interface="desktop">
        <Probe />
        <Frame />
      </ShellProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  shell = null;
});

describe('the window layer', () => {
  it(
    'hides the frame under it while open (hidden, inert) and restores frame, scroll and focus on close',
    { timeout: 5000 },
    async () => {
      expect(layer()).toBeNull();
      const opener = document.querySelector<HTMLButtonElement>('[data-opener]')!;
      opener.focus();
      await act(async () => opener.click());
      const el = layer()!;
      expect(el).not.toBeNull();
      expect(el.parentElement).toBe(document.body);
      expect(el.getAttribute('role')).toBe('dialog');
      expect(el.getAttribute('aria-label')).toBe('Create wallet');
      expect(el.querySelector('[data-desktop-header="brand-only"]')).not.toBeNull();
      expect(hiddenParts()).toEqual(['header', 'main', 'footer']);
      expect(document.querySelector<HTMLElement>('[data-overlay-host]')!.hidden).toBe(false);
      expect(el.contains(document.activeElement)).toBe(true);
      expect(shell?.holds).toContain(WINDOW_LAYER_HOLD);
      expect(document.body.style.overflow).toBe('');

      await act(async () => setOpen(false));
      expect(layer()).toBeNull();
      expect(hiddenParts()).toEqual([]);
      expect(parts().some((p) => p.hidden || p.hasAttribute('inert'))).toBe(false);
      expect(window.scrollTo).toHaveBeenCalled();
      expect(document.activeElement).toBe(opener);
      expect(shell?.holds).not.toContain(WINDOW_LAYER_HOLD);
    }
  );

  it('calls onClose on Escape and on its Close control', { timeout: 5000 }, async () => {
    await act(async () => setOpen(true));
    await key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () =>
      layer()!.querySelector<HTMLButtonElement>('[data-window-close]')!.click()
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps Tab inside the layer', { timeout: 5000 }, async () => {
    await act(async () => setOpen(true));
    const last = layer()!.querySelector<HTMLElement>('[data-last]')!;
    last.focus();
    await key('Tab');
    expect(document.activeElement).toBe(layer()!.querySelector('[data-brand]'));
    await key('Tab', true);
    expect(document.activeElement).toBe(last);
  });

  it('routes the brand through the dirty flow close question without a document link', async function windowBrandAsksBeforeDiscarding() {
    function DirtyFlow() {
      const [asking, setAsking] = useState(false);
      return (
        <>
          <WindowLayer open onClose={() => setAsking(true)} label="Create wallet">
            <input defaultValue="Wallet name" />
            {asking ? (
              <div role="alertdialog" aria-label="Discard changes?">
                <button type="button" onClick={() => setAsking(false)}>
                  Keep editing
                </button>
              </div>
            ) : null}
          </WindowLayer>
        </>
      );
    }
    await act(async () =>
      root!.render(
        <ShellProvider config={registryConfig} interface="desktop">
          <DirtyFlow />
        </ShellProvider>
      )
    );
    const brand = layer()!.querySelector<HTMLAnchorElement>('[data-brand]')!;
    expect(brand.hasAttribute('href')).toBe(false);
    expect(brand.getAttribute('role')).toBe('button');
    await act(async () => brand.click());
    expect(layer()!.querySelector('[role="alertdialog"]')?.getAttribute('aria-label')).toBe(
      'Discard changes?'
    );
    expect(layer()).not.toBeNull();
    await act(async () =>
      layer()!.querySelector<HTMLButtonElement>('[role="alertdialog"] button')!.click()
    );
    brand.focus();
    await key('Enter');
    expect(layer()!.querySelector('[role="alertdialog"]')).not.toBeNull();
    await act(async () =>
      layer()!.querySelector<HTMLButtonElement>('[role="alertdialog"] button')!.click()
    );
    brand.focus();
    await key(' ');
    expect(layer()!.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  it('refuses a second layer while one is open', { timeout: 5000 }, async () => {
    await act(async () => setOpen(true));
    await act(async () => setSecond(true));
    expect(document.querySelectorAll('[data-window-layer]')).toHaveLength(1);
    expect(document.querySelector('[data-second]')).toBeNull();
    await act(async () => setOpen(false));
    // The first one closed: the second takes the layer.
    expect(document.querySelector('[data-second]')).not.toBeNull();
    await act(async () => setSecond(false));
    expect(frame().hidden).toBe(false);
  });

  it('renders its children in place on the phone', { timeout: 5000 }, async () => {
    await act(async () => root?.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => {
      root = createRoot(container);
      root.render(
        <ShellProvider config={registryConfig} interface="phone">
          <WindowLayer open onClose={onClose} label="Create wallet">
            <p data-phone-child="" />
          </WindowLayer>
        </ShellProvider>
      );
    });
    expect(container.querySelector('[data-phone-child]')).not.toBeNull();
    expect(layer()).toBeNull();
  });
});

async function windowTabOrderExcludesInertSteps() {
  await act(async () => setOpen(true));
  const last = layer()!.querySelector<HTMLElement>('[data-last]')!;
  const brand = layer()!.querySelector<HTMLElement>('[data-brand]')!;
  expect(layer()!.querySelector('[data-inert-control]')!.closest('[inert]')).not.toBeNull();
  last.focus();
  await key('Tab');
  expect(document.activeElement).toBe(brand);
  await key('Tab', true);
  expect(document.activeElement).toBe(last);
}

it(windowTabOrderExcludesInertSteps.name, windowTabOrderExcludesInertSteps);
