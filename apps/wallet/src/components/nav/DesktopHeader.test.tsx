// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setSelection = vi.fn();
let theme: 'light' | 'dark' | 'system' = 'light';
vi.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ selection: { theme }, setSelection }),
}));

import { DesktopFooter, WALLET_VERSION } from './DesktopFooter';
import { DesktopHeader } from './DesktopHeader';
import { nextTheme } from './ThemeButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
const q = (s: string) => container.querySelector(s);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setSelection.mockReset();
  theme = 'light';
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('the desktop header outside the shell', () => {
  it('renders without a shell or wallet provider: links into the wallet, no search, a sign-in link', async () => {
    await act(async () => root.render(<DesktopHeader />));
    expect(q('header[data-desktop-header="full"]')).not.toBeNull();
    const links = Array.from(container.querySelectorAll('[data-page-link]'));
    expect(links.map((a) => a.textContent)).toEqual(['Wallet', 'Swap', 'Activity', 'Discover']);
    expect(links[1].getAttribute('href')).toContain('screen=swap');
    expect(q('[aria-current="page"]')).toBeNull();
    expect(q('[data-header-search]')).toBeNull();
    expect(q('[data-sign-in]')?.textContent).toBe('Sign in');
  });

  it('keeps the brand alone in the brand-only variant', async () => {
    await act(async () => root.render(<DesktopHeader variant="brand-only" />));
    expect(q('[data-brand]')).not.toBeNull();
    expect(q('[data-brand]')?.tagName).toBe('DIV');
    expect(q('[data-brand]')?.hasAttribute('href')).toBe(false);
    expect(q('[data-brand]')?.getAttribute('aria-label')).toBe('Paxeer Wallet');
    expect(q('[data-page-links]')).toBeNull();
    expect(q('[data-theme-button]')).toBeNull();
  });

  it('steps the theme light, dark, system', async () => {
    await act(async () => root.render(<DesktopHeader />));
    expect(q('[data-theme-button]')?.getAttribute('aria-label')).toBe('Light theme');
    await act(async () => (q('[data-theme-button]') as HTMLButtonElement).click());
    expect(setSelection).toHaveBeenCalledWith({ theme: 'dark' });
    expect([nextTheme('light'), nextTheme('dark'), nextTheme('system')]).toEqual([
      'dark',
      'system',
      'light',
    ]);
  });
});

describe('the desktop footer', () => {
  it('shows privacy, explorer, version and network, and no terms', async () => {
    await act(async () => root.render(<DesktopFooter />));
    expect(q('[data-footer-link="privacy"]')?.getAttribute('href')).toContain('privacy/');
    expect(q('[data-footer-link="explorer"]')?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(q('[data-footer-version]')?.textContent).toContain(WALLET_VERSION);
    expect(q('[data-footer-network]')).not.toBeNull();
    expect(q('[data-footer-install]')).toBeNull();
    expect(container.textContent).not.toMatch(/terms/i);
  });

  it('keeps privacy alone in the privacy-only variant', async () => {
    await act(async () => root.render(<DesktopFooter variant="privacy-only" />));
    expect(container.querySelectorAll('a')).toHaveLength(1);
  });
});
