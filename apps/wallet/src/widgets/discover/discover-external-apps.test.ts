// @vitest-environment jsdom
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';
import type { ShellApi } from '@/widgets/shell/context';
import { DISCOVER_APPS, matchApps } from './discoverApps';
import { useOpenApp } from './DiscoverParts';
import { AppCard, AppRow } from './RankedTokenList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const externalApps = [
  {
    id: 'sidiora',
    title: 'Sidiora DEX',
    url: 'https://app.hyperpax.xyz',
    art: '/wallet/sidiora_swap_icon.svg',
  },
] as const;

let container: HTMLDivElement;
let root: Root;
let shell: ShellApi;
let locale: ReturnType<typeof useLocale>;

function Apps({ phone }: { phone: boolean }) {
  const open = useOpenApp();
  const currentShell = useShell();
  const currentLocale = useLocale();
  useLayoutEffect(() => {
    shell = currentShell;
    locale = currentLocale;
  });
  return createElement(
    phone ? 'ul' : 'div',
    null,
    DISCOVER_APPS.map((app) =>
      createElement(phone ? AppRow : AppCard, { key: app.id, app, onOpen: open })
    )
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/wallet/');
});

test.each(['phone', 'desktop'] as const)(
  '%s Discover tiles keep their names and open externally without a frame',
  async (iface) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const routerPush = vi.fn();
    await act(async () => {
      root.render(
        createElement(LocaleProvider, {
          children: createElement(ShellProvider, {
            interface: iface,
            routerPush,
            children: createElement(Apps, { phone: iface === 'phone' }),
          }),
        })
      );
    });
    const initialLocation = shell.location;
    const initialHref = window.location.href;
    const initialHistoryLength = window.history.length;
    const initialLocale = locale.locale;

    for (const language of SUPPORTED_LOCALES) {
      await act(async () => locale.setLocale(language));
      expect(document.documentElement.lang).toBe(language);
      for (const expected of externalApps) {
        const apps = DISCOVER_APPS.filter((app) => app.id === expected.id);
        expect(apps).toHaveLength(1);
        expect(apps[0]).toMatchObject({
          title: expected.title,
          art: expected.art,
          target: { kind: 'external', url: expected.url },
          leaves: true,
        });
        expect(matchApps(expected.title.toLowerCase())).toContain(apps[0]);
        const icon = resolve(
          __dirname,
          '../../../public',
          expected.art.slice('/wallet/'.length)
        );
        expect(statSync(icon).isFile()).toBe(true);

        const tile = container.querySelector<HTMLButtonElement>(
          `[data-discover-app="${expected.id}"]`
        );
        if (!tile) throw new Error(`Discover tile ${expected.title} is missing`);
        expect(tile.textContent).toContain(expected.title);
        expect(tile.querySelector('img')?.getAttribute('src')).toBe(expected.art);
        expect(tile.querySelector('.lucide-external-link')).not.toBeNull();
        opened.mockClear();
        await act(async () => tile.click());
        expect(opened).toHaveBeenCalledExactlyOnceWith(
          `${expected.url}/`,
          '_blank',
          'noopener,noreferrer'
        );
        expect(container.querySelector('iframe, frame, object, embed')).toBeNull();
        expect(shell.location).toEqual(initialLocation);
        expect(window.location.href).toBe(initialHref);
        expect(window.history.length).toBe(initialHistoryLength);
        expect(routerPush).not.toHaveBeenCalled();
      }
    }
    expect(
      DISCOVER_APPS.some((app) => app.id === 'colosseum' || app.id === 'kindlelaunch')
    ).toBe(false);
    expect(
      container.querySelector('[data-discover-app=colosseum], [data-discover-app=kindlelaunch]')
    ).toBeNull();
    await act(async () => locale.setLocale(initialLocale));
  }
);
