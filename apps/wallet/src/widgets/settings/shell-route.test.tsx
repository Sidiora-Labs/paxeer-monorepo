// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import type { ShellCore } from '@/widgets/shell/context';
import { useShellCore } from '@/widgets/shell/useShell';
import { topRoute } from '@/widgets/shell/navigator';
import { registryConfig, desktopPresentation } from '@/widgets/shell/registerShellRoute';
import { presentLocation } from '@/widgets/shell/desktop/presentation';
import { useInitialSettingsSection } from './shell-route';

let view: Mounted | null = null;
let shell: ShellCore | null = null;
const initialWidth = window.innerWidth;

function NavigationProbe({ split }: { split: boolean }) {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  useInitialSettingsSection(split);
  return null;
}

function api(): ShellCore {
  if (!shell) throw new Error('Settings navigation is not mounted');
  return shell;
}

beforeEach(() => {
  window.history.pushState(null, '', '/wallet/');
  shell = null;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  shell = null;
  window.innerWidth = initialWidth;
  window.history.replaceState(null, '', '/wallet/');
});

async function settings_initial_desktop_pane_replaces_history_and_preserves_the_list() {
  window.innerWidth = 1280;
  view = await mount(
    <ShellProvider config={registryConfig} interface="desktop">
      <NavigationProbe split={window.innerWidth >= 1024} />
    </ShellProvider>
  );
  const length = window.history.length;
  for (let opening = 0; opening < 2; opening += 1) {
    await act(async () => api().navigate({ name: 'settings' }));
    expect(window.history.length).toBe(length + 1);
    expect(api().depth).toBe(1);
    expect(topRoute(api().location)).toEqual({ name: 'settings', page: 'preferences' });
    const scene = presentLocation(api().location, desktopPresentation);
    expect(scene.page.settings?.root.route).toEqual({ name: 'settings' });
    expect(scene.page.settings?.pane?.route).toEqual({ name: 'settings', page: 'preferences' });
    expect(scene.page.settings?.paneDepth).toBe(1);
    await act(async () => {
      const back = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true })
      );
      window.history.back();
      await back;
    });
    expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
    expect(api().location.sheets).toEqual([]);
    expect(api().depth).toBe(0);
  }
}

async function settings_narrow_desktop_keeps_the_section_list() {
  window.innerWidth = 768;
  view = await mount(
    <ShellProvider config={registryConfig} interface="desktop">
      <NavigationProbe split={window.innerWidth >= 1024} />
    </ShellProvider>
  );
  const length = window.history.length;
  await act(async () => api().navigate({ name: 'settings' }));
  expect(window.history.length).toBe(length + 1);
  expect(topRoute(api().location)).toEqual({ name: 'settings' });
}

async function settings_initial_selection_preserves_an_addressed_page() {
  view = await mount(
    <ShellProvider config={registryConfig} interface="desktop">
      <NavigationProbe split />
    </ShellProvider>
  );
  const length = window.history.length;
  await act(async () => api().navigate({ name: 'settings', page: 'appearance' }));
  expect(window.history.length).toBe(length + 1);
  expect(topRoute(api().location)).toEqual({ name: 'settings', page: 'appearance' });
}

test(
  settings_initial_desktop_pane_replaces_history_and_preserves_the_list.name,
  settings_initial_desktop_pane_replaces_history_and_preserves_the_list
);
test(
  settings_narrow_desktop_keeps_the_section_list.name,
  settings_narrow_desktop_keeps_the_section_list
);
test(
  settings_initial_selection_preserves_an_addressed_page.name,
  settings_initial_selection_preserves_an_addressed_page
);
