// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/wallet/approval/ApprovalHost', () => ({
  ApprovedWalletProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('./ExchangeView', () => ({ ExchangeView: () => <section aria-label="Exchange" /> }));
vi.mock('./BridgeView', () => ({ BridgeView: () => <section aria-label="Bridge" /> }));
vi.mock('./LaunchpadView', () => ({ LaunchpadView: () => <section aria-label="Launchpad" /> }));
vi.mock('./InferenceView', () => ({ InferenceView: () => <section aria-label="Inference" /> }));
vi.mock('./WebDataView', () => ({ WebDataView: () => <section aria-label="Web data" /> }));
vi.mock('./FeeChoice', () => ({ FeesView: () => <section aria-label="Fees" /> }));
vi.mock('./useSurface', () => ({
  useWebDataCaps: () => ({ caps: { state: 'loading' }, refreshCaps: () => undefined }),
}));

import { SURFACE_ROUTES } from './routes';
import { SurfacePage } from './SurfacePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function render(surface: (typeof SURFACE_ROUTES)[number]['id']): Promise<void> {
  await act(async () => {
    root.render(<SurfacePage surface={surface} />);
  });
}

describe('SurfacePage', () => {
  it('draws the pushed header with Back and the route label as the page heading', async () => {
    await render('exchange');
    const header = host.querySelector('header');
    expect(header).not.toBeNull();
    expect(header?.querySelector('button[aria-label="Back"]')).not.toBeNull();
    const heading = header?.querySelector('h1');
    expect(heading?.textContent).toBe('Exchange');
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    expect(host.querySelectorAll('h1')).toHaveLength(1);
  });

  it('lists the six surfaces as chips with the current one marked and no wallet chip', async () => {
    await render('bridge');
    const nav = host.querySelector('nav[aria-label="Paxeer X"]');
    const links = Array.from(nav?.querySelectorAll('a') ?? []);
    expect(links.map((link) => link.textContent)).toEqual(
      SURFACE_ROUTES.map((route) => route.label)
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      SURFACE_ROUTES.map((route) => route.href)
    );
    expect(links.some((link) => link.getAttribute('href') === '/')).toBe(false);
    expect(links.some((link) => link.textContent === 'Wallet')).toBe(false);
    const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual(['Bridge']);
  });

  it('shows the route description as the sub line under the chips', async () => {
    await render('inference');
    const nav = host.querySelector('nav[aria-label="Paxeer X"]');
    const sub = nav?.nextElementSibling;
    expect(sub?.tagName).toBe('P');
    expect(sub?.textContent).toBe('Fund asks and view peer earnings');
    expect(host.querySelector('header h1')?.textContent).toBe('Inference');
  });
});
