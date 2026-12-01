// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import * as catalogue from './catalogue';
import { DEFAULT_SELECTION, THEME_IDS, themeCatalogue } from './catalogue';
import { AppearanceSettings } from './AppearanceSettings';
import { ThemeProvider } from './ThemeProvider';
import { KonstaRoot } from './KonstaRoot';
import { ThemeEnvironmentStore } from './environment';
import { libraryColour, libraryProperties, libraryRoot } from './library-colours.test-support';
import { readSelection, THEME_STORAGE_KEY } from './persistence';
import { resolveTheme } from './resolve';
import { DEFAULT_ENVIRONMENT } from './schema';
import { themeStyleSheet } from './styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ios_theme_style_sheet_names_no_colour_of_the_library() {
  const names = [...themeStyleSheet().matchAll(/(?:\{|;)(--[\w-]+):/g)].map(([, name]) => name);
  const walletColour =
    /^--color-(?:(?:surface|text|action|status|border|overlay|control)-|(?:focus-ring|icon|switch-thumb)$)/;
  for (const name of names.filter((name) => name.startsWith('--color-'))) {
    expect(name).toMatch(walletColour);
  }
  const libraryNames = Object.keys(libraryProperties());
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((name) => libraryNames.includes(name) || name.startsWith('--k-'))).toEqual(
    []
  );
  expect(names.some((name) => /^--color-(?:ios|md|brand)-/.test(name))).toBe(false);
  expect(existsSync(path.join(__dirname, 'konsta.ts'))).toBe(false);
}

function ios_theme_catalogue_holds_light_and_dark_alone() {
  expect(THEME_IDS).toEqual(['light', 'dark']);
  expect(Object.keys(themeCatalogue.themes)).toEqual(['light', 'dark']);
  expect(DEFAULT_SELECTION).toEqual({ theme: 'system' });
  for (const key of ['accents', 'accentInks', 'fonts', 'sizes', 'densities']) {
    expect(themeCatalogue).not.toHaveProperty(key);
  }
  for (const key of ['ACCENT_IDS', 'ACCENT_INKS', 'FONT_IDS', 'SIZE_IDS', 'DENSITY_IDS']) {
    expect(catalogue).not.toHaveProperty(key);
  }
}

function ios_theme_selection_of_an_earlier_build_gives_the_start_value() {
  try {
    const earlier = {
      theme: 'contrast-light',
      accent: 'rose',
      font: 'mono',
      size: 'large',
      density: 'dense',
    };
    for (const selection of [
      earlier,
      { theme: 'contrast-dark' },
      ...['accent', 'font', 'size', 'density'].map((key) => ({
        theme: 'dark',
        [key]: earlier[key as keyof typeof earlier],
      })),
    ]) {
      window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(selection));
      expect(() => readSelection(window.localStorage, null)).not.toThrow();
      expect(readSelection(window.localStorage, null)).toEqual(DEFAULT_SELECTION);
    }
  } finally {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  }
}

function ios_theme_fonts_name_the_system_font_alone() {
  const ios = libraryProperties()['--font-ios'];
  for (const theme of THEME_IDS) {
    const properties = resolveTheme({ theme }, DEFAULT_ENVIRONMENT).properties;
    expect(properties['--font-sans']).toBe(ios);
    expect(properties['--font-display']).toBe(ios);
    expect(properties['--font-mono']).toBe(
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    );
    for (const name of ['--font-sans', '--font-display', '--font-mono']) {
      expect(properties[name]).not.toMatch(/Paxeer|Pangram|JetBrains|Open Runde/i);
    }
  }
  for (const file of ['globals.css', 'layout.tsx']) {
    const source = readFileSync(path.join(__dirname, '../app', file), 'utf8');
    expect(source).not.toMatch(/\.(?:otf|ttf|woff2?)\b|@font-face|as=["']font["']/i);
  }
}

function ios_theme_surface_and_action_tokens_follow_the_library() {
  const library = libraryProperties();
  const surfaces = {
    base: 'surface',
    raised: 'surface-1',
    card: 'surface-2',
    control: 'surface-variant',
    overlay: 'surface-3',
  };
  for (const theme of THEME_IDS) {
    const { properties, themeColor } = resolveTheme({ theme }, DEFAULT_ENVIRONMENT);
    for (const [token, role] of Object.entries(surfaces)) {
      const name = `--color-ios-${theme}-${role}`;
      expect(library).toHaveProperty(name);
      expect(properties[`--color-surface-${token}`]).toBe(`var(${name})`);
      expect(libraryColour(properties[`--color-surface-${token}`])).toBe(library[name]);
    }
    expect(themeColor).toBe(themeCatalogue.themes[theme].canvas);
    expect(
      libraryColour(themeCatalogue.themes[theme].colors.surface.base)
        .toLowerCase()
        .replace(/^#000$/, '#000000')
    ).toBe(themeColor);
    expect(properties['--color-action-primary']).toBe('var(--color-ios-primary)');
    expect(libraryColour(properties['--color-action-primary'])).toBe(
      library['--color-brand-primary']
    );
    expect(properties['--color-action-control-fill']).toBe(properties['--color-action-primary']);
    expect(properties['--color-action-text']).toBe(properties['--color-action-primary']);
    expect(properties['--color-action-on-primary']).toBe('#ffffff');
    expect(themeCatalogue.themes[theme].colors.status).toEqual(
      theme === 'light'
        ? { success: '#248a3d', danger: '#ff3b30', warning: '#c93400', info: '#007aff' }
        : { success: '#30d158', danger: '#ff453a', warning: '#ff9f0a', info: '#0a84ff' }
    );
    for (const token of [
      'action-primary-muted',
      ...['success', 'danger', 'warning', 'info'].map((status) => `status-${status}`),
    ]) {
      expect(properties[`--color-${token}-surface`]).toBe(
        `var(--color-ios-${theme}-surface-variant)`
      );
      expect(libraryColour(properties[`--color-${token}-surface`])).toBe(
        library[`--color-ios-${theme}-surface-variant`]
      );
    }
  }
  expect(readFileSync(path.join(libraryRoot, 'plugin-colors.js'), 'utf8')).toContain(
    '...iosColors(hex)'
  );
  expect(readFileSync(path.join(libraryRoot, 'color-utils/ios-colors.js'), 'utf8')).toContain(
    "'ios-primary': hex"
  );
}

async function ios_theme_settings_offer_system_light_and_dark_alone() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const environment = new ThemeEnvironmentStore({ colorScheme: 'light', reducedMotion: false });
  try {
    await act(async () =>
      root.render(
        <ThemeProvider storage={null} environment={environment}>
          <KonstaRoot>
            <AppearanceSettings />
          </KonstaRoot>
        </ThemeProvider>
      )
    );
    expect(
      [...container.querySelectorAll('[data-group]')].map((group) =>
        group.getAttribute('data-group')
      )
    ).toEqual(['theme']);
    const options = [
      ...container.querySelectorAll<HTMLButtonElement>('[data-group="theme"] [data-option]'),
    ];
    expect(options.map((option) => option.dataset.option)).toEqual(['system', 'light', 'dark']);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await act(async () => options[2].click());
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    await act(async () => options[0].click());
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await act(async () => environment.set({ colorScheme: 'dark', reducedMotion: false }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    const app = container.querySelector<HTMLElement>('.k-app')!;
    expect(app.classList.contains('k-ios')).toBe(true);
    expect(app.classList.contains('safe-areas')).toBe(true);
    expect(app.style.display).toBe('contents');
    const settings = readFileSync(
      path.join(__dirname, '../widgets/settings/SettingsWidget.tsx'),
      'utf8'
    );
    expect(settings).toContain('label="Appearance"');
    expect(renderToStaticMarkup(<KonstaRoot>Wallet</KonstaRoot>)).not.toContain('k-color-');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

test(
  ios_theme_style_sheet_names_no_colour_of_the_library.name,
  ios_theme_style_sheet_names_no_colour_of_the_library
);
test(
  ios_theme_catalogue_holds_light_and_dark_alone.name,
  ios_theme_catalogue_holds_light_and_dark_alone
);
test(
  ios_theme_selection_of_an_earlier_build_gives_the_start_value.name,
  ios_theme_selection_of_an_earlier_build_gives_the_start_value
);
test(ios_theme_fonts_name_the_system_font_alone.name, ios_theme_fonts_name_the_system_font_alone);
test(
  ios_theme_surface_and_action_tokens_follow_the_library.name,
  ios_theme_surface_and_action_tokens_follow_the_library
);
test(
  ios_theme_settings_offer_system_light_and_dark_alone.name,
  ios_theme_settings_offer_system_light_and_dark_alone
);
