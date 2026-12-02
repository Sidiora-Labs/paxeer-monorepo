// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEADER_HEIGHT,
  ShellHeader,
  collapseProgress,
  fallbackBackTarget,
  headerHeight,
  titleFit,
} from './ShellHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function render(node: React.ReactNode) {
  await act(async () => {
    root = root ?? createRoot(container);
    root.render(node);
  });
}

describe('header height', () => {
  it('adds the large-title row and the search row to the bar', () => {
    expect(headerHeight({ variant: 'pushed' })).not.toContain('--size-large-title');
    expect(headerHeight({ variant: 'pushed', largeTitle: true })).toContain('--size-large-title');
    expect(HEADER_HEIGHT['root-search']).toContain('--space-2');
    expect(HEADER_HEIGHT['sheet-root']).toContain('--size-grabber-height');
    expect(HEADER_HEIGHT.pushed).toContain('--safe-area-top');
  });
});

describe('collapse and title fit', () => {
  it('collapses over the height of the large-title row', () => {
    expect(collapseProgress(0, 52)).toBe(0);
    expect(collapseProgress(26, 52)).toBe(0.5);
    expect(collapseProgress(200, 52)).toBe(1);
    expect(collapseProgress(-10, 52)).toBe(0);
  });

  it('fits titles through at most two closed-ramp steps and then wraps', () => {
    expect(titleFit(100, 200)).toEqual({ scale: 1, wrap: false });
    expect(titleFit(100, 95)).toEqual({ scale: 16 / 17, wrap: false });
    expect(titleFit(100, 90)).toEqual({ scale: 15 / 17, wrap: false });
    expect(titleFit(200, 100)).toEqual({ scale: 15 / 17, wrap: true });
    expect(titleFit(1000, 100)).toEqual({ scale: 15 / 17, wrap: true });
    expect(titleFit(100, 80, 34)).toEqual({ scale: 17 / 34, wrap: false });
    expect(titleFit(1000, 100, 34)).toEqual({ scale: 17 / 34, wrap: true });
  });
});

describe('navigation bar', () => {
  it('outside the shell, a pushed bar with a large title keeps one heading and goes back', async () => {
    const back = vi.fn();
    await render(
      <ShellHeader variant="pushed" title="Account" largeTitle titleId="page-title" onBack={back} />
    );
    const headings = container.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].id).toBe('page-title');
    expect(headings[0].tabIndex).toBe(-1);
    expect(headings[0].textContent).toBe('Account');
    expect(container.querySelector('[data-shell-large-title]')).not.toBeNull();
    // Visible titles are not read twice.
    for (const shown of container.querySelectorAll('[data-fit]')) {
      expect(shown.closest('[aria-hidden="true"]')).not.toBeNull();
    }
    await act(async () => container.querySelector<HTMLButtonElement>('[data-shell-back]')?.click());
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('collapses the large title as the window scrolls', async () => {
    await render(<ShellHeader variant="pushed" title="Account" largeTitle />);
    const bar = container.querySelector<HTMLElement>('header[data-shell-header]');
    expect(bar?.style.getPropertyValue('--shell-collapse')).toBe('0');
    Object.defineProperty(window, 'scrollY', { value: 400, configurable: true });
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(bar?.hasAttribute('data-scrolled')).toBe(true);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('shows a disabled back that cannot be used', async () => {
    const back = vi.fn();
    await render(<ShellHeader variant="pushed" title="Send" backDisabled onBack={back} />);
    const button = container.querySelector<HTMLButtonElement>('[data-shell-back]');
    expect(button?.disabled).toBe(true);
    await act(async () => button?.click());
    expect(back).not.toHaveBeenCalled();
  });

  it('offers Cancel while the search is in use and clears it', async () => {
    const onChange = vi.fn();
    await render(
      <ShellHeader
        variant="root-search"
        search={{ value: 'pax', placeholder: 'Search', onChange }}
      />
    );
    const cancel = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Cancel'
    );
    expect(cancel).toBeDefined();
    await act(async () => cancel?.click());
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('heads the Wallet tab with the account switcher and no visible title', async () => {
    const onPress = vi.fn();
    await render(
      <ShellHeader
        variant="root-account"
        heading="Wallet"
        titleId="t"
        account={{ name: 'Main', onPress }}
      />
    );
    expect(container.querySelector('[data-shell-large-title]')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('Wallet');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-shell-account]')?.click()
    );
    expect(onPress).toHaveBeenCalled();
  });
});

describe('standalone back targets', () => {
  it.each([
    ['/wallet/account/history/', '/wallet/account/'],
    ['/wallet/account/plan/', '/wallet/account/'],
    ['/wallet/account/move/', '/wallet/account/'],
    ['/wallet/account/history', '/wallet/account/'],
    ['/wallet/account/', '/wallet/?screen=settings&page=account'],
    ['/wallet/surfaces/bridge/', '/wallet/?screen=discover'],
    ['/wallet/privacy/', '/wallet/'],
    ['/account/history/', '/wallet/account/'],
    ['/surfaces/bridge/', '/wallet/?screen=discover'],
    ['/walletish/account/history/', '/wallet/'],
  ])('returns the parent of %s', (path, expected) => {
    const target = fallbackBackTarget(path);
    expect(target).toBe(expected);
    expect(new URL(target, window.location.origin).pathname.endsWith('/')).toBe(true);
  });
});
