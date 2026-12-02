// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { THEME_IDS, themeCatalogue } from './catalogue';
import { AppearanceSettings } from './AppearanceSettings';
import { ThemeEnvironmentStore } from './environment';
import { THEME_STORAGE_KEY } from './persistence';
import { ThemeProvider } from './ThemeProvider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

function rootProperty(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

function option(group: string, id: string): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>(
    `[data-group="${group}"] [data-option="${id}"]`
  );
  if (!element) throw new Error(`option ${group}/${id} is not rendered`);
  return element;
}

async function choose(group: string, id: string) {
  await act(async () => {
    option(group, id).click();
  });
}

beforeEach(async () => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('style');
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ThemeProvider
        environment={new ThemeEnvironmentStore({ colorScheme: 'light', reducedMotion: false })}
      >
        <AppearanceSettings />
      </ThemeProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

describe('AppearanceSettings', () => {
  it('renders a picker for every choice with the current selection checked', () => {
    // The radiogroup is the kit's inset group; its picker name sits on the wrapper around it.
    const groups = [...container.querySelectorAll('[role="radiogroup"]')].map((group) =>
      group.closest('[data-group]')?.getAttribute('data-group')
    );
    expect(groups).toEqual(['theme']);
    for (const id of ['system', ...THEME_IDS]) option('theme', id);
    expect(option('theme', 'system').getAttribute('aria-checked')).toBe('true');
    expect(option('theme', 'light').getAttribute('aria-checked')).toBe('false');
    expect(
      container.querySelector('[data-testid="theme-preview"]')!.getAttribute('data-theme-preview')
    ).toBe('light');
  });

  it('changes the applied properties from each picker', async () => {
    await choose('theme', 'dark');
    expect(rootProperty('--color-surface-base')).toBe(
      themeCatalogue.themes['dark'].colors.surface.base
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(option('theme', 'dark').getAttribute('aria-checked')).toBe('true');
    expect(
      container.querySelector('[data-testid="theme-preview"]')!.getAttribute('data-theme-preview')
    ).toBe('dark');

    await choose('theme', 'system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    expect(JSON.parse(window.localStorage.getItem(THEME_STORAGE_KEY)!)).toEqual({
      theme: 'system',
    });
  });
});
