// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  paxeer: null as null | { wallet: object; isAuthenticated: boolean; authError: string | null; publicWallet: { address: string } | null },
  replace: [] as string[],
  opened: [] as Array<string | undefined>,
}));

vi.mock('wagmi', () => ({ useAccount: () => ({ isConnected: false, connector: undefined, address: undefined }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: (target: string) => { state.replace.push(target); } }) }));
vi.mock('@/shell/embedded-sign-in', () => ({ readReturnPath: () => '/', useEmbeddedAutoConnect: () => ({ connecting: false, error: null }) }));
vi.mock('@/core/wallet-sdk/embedded_sdk/embedded', () => ({ PAXEER_CONNECTOR_ID: 'paxeer', usePaxeerOptional: () => state.paxeer }));
vi.mock('@/shell/auth-modal-store', () => ({ openAuthModal: (reason?: string) => { state.opened.push(reason); } }));

const AuthCallbackPage = (await import('./page')).default;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function mount(address: string): HTMLDivElement {
  window.history.replaceState(null, '', address);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<AuthCallbackPage />));
  mounted = { root, container };
  return container;
}
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
  }
  mounted = null;
  state.paxeer = null;
  state.replace = [];
  state.opened = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function visibleText(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only').forEach(node => node.remove());
  return clone.textContent ?? '';
}

function actions(container: HTMLElement) {
  const controls = [...container.querySelectorAll<HTMLElement>('a, button')];
  const wallet = controls.find(control => control.textContent === 'Sign in with a wallet');
  const home = controls.find(control => control.textContent === 'Go home');
  return { controls, wallet, home };
}

function expectBothActions(container: HTMLElement) {
  const { wallet, home } = actions(container);
  expect(wallet?.tagName).toBe('BUTTON');
  // The accent main action.
  expect(wallet!.className).toContain('bg-accent');
  expect(wallet!.className).toContain('text-on-accent');
  expect(home?.getAttribute('href')).toBe('/');
  expect(home!.className).not.toContain('bg-accent');
  act(() => { wallet!.click(); });
  expect(state.opened).toHaveLength(1);
}

describe('auth callback', () => {
  it('authCallbackShowsTheReturnedError', () => {
    const fetchCalls: unknown[] = [];
    vi.stubGlobal('fetch', (...args: unknown[]) => { fetchCalls.push(args); return Promise.reject(new Error('no network in tests')); });
    const stored: unknown[] = [];
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((...args) => { stored.push(args); });
    const cookie = document.cookie;

    let container = mount('/auth/callback#error=access_denied&error_code=otp_expired&error_description=Link+expired');
    expect(container.querySelector('h1')?.textContent).toBe('Sign-in link did not work');
    expect(visibleText(container)).toContain('Link expired');
    expect(visibleText(container)).not.toContain('Email sign-in is not available yet');
    expectBothActions(container);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;
    state.opened = [];

    // Markup in the description is shown as text, never as markup.
    const markup = '<img src=x onerror=alert(1)><b>bold</b>';
    container = mount(`/auth/callback#error=server_error&error_description=${encodeURIComponent(markup)}`);
    expect(container.querySelector('img, b')).toBeNull();
    expect(visibleText(container)).toContain(markup);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;

    // A long description is cut to at most 200 characters.
    const long = 'A'.repeat(500);
    container = mount(`/auth/callback#error=access_denied&error_description=${long}`);
    const body = [...container.querySelectorAll('p')].find(paragraph => paragraph.textContent?.includes('AAAA'))!;
    expect(body.textContent!.length).toBeLessThanOrEqual(200);
    expect(body.textContent!.length).toBeGreaterThan(100);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;

    // With email sign-in set up, the returned error still decides the page and nothing finishes a sign-in.
    state.paxeer = { wallet: {}, isAuthenticated: false, authError: null, publicWallet: null };
    container = mount('/auth/callback#error=access_denied&error_description=Link+expired');
    expect(container.querySelector('h1')?.textContent).toBe('Sign-in link did not work');
    expect(visibleText(container)).toContain('Link expired');
    expect(state.replace).toEqual([]);

    // Nothing from the fragment is stored or sent anywhere.
    expect(fetchCalls).toEqual([]);
    expect(stored).toEqual([]);
    expect(document.cookie).toBe(cookie);
  });

  it('authCallbackOffersWalletSignIn', () => {
    // Sign-in by email is not set up here: a neutral sign-in icon, never a warning, and two ways on.
    const container = mount('/auth/callback');
    expect(container.querySelector('h1')?.textContent).toBe('Email sign-in');
    const icons = [...container.querySelectorAll('svg')].map(svg => svg.getAttribute('class') ?? '');
    expect(icons.some(name => name.includes('lucide-log-in'))).toBe(true);
    expect(icons.some(name => /triangle|alert/.test(name))).toBe(false);
    expect(visibleText(container)).toContain('Email sign-in is not available yet');
    expectBothActions(container);
  });
});
