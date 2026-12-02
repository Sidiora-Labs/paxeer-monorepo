// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { Glass } from 'konsta/react';
import { expect, test } from 'vitest';
import * as catalogue from './catalogue';
import { DEFAULT_SELECTION, THEME_IDS, themeCatalogue } from './catalogue';
import { AppearanceSettings } from './AppearanceSettings';
import { ThemeProvider } from './ThemeProvider';
import { KonstaRoot } from './KonstaRoot';
import { ThemeEnvironmentStore } from './environment';
import { libraryProperties, libraryRoot } from './library-colours.test-support';
import { readSelection, THEME_STORAGE_KEY } from './persistence';
import { resolveTheme } from './resolve';
import { DEFAULT_ENVIRONMENT } from './schema';
import { themeStyleSheet } from './styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ios_theme_style_sheet_names_no_colour_of_the_library() {
  const names = [...themeStyleSheet().matchAll(/(?:\{|;)(--[\w-]+):/g)].map(([, name]) => name);
  const walletColour =
    /^--color-(?:(?:surface|raised|text|action|status|border|state|overlay|control)-|(?:focus-ring|focus-gap|icon|switch-thumb|qr-light|qr-dark|token-fallback|token-letter)$)/;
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

// Platform families first and `system-ui` after them, so that every environment reaches a family with real
// medium, semibold and bold faces.
const SANS_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif';

function ios_theme_fonts_name_the_system_font_alone() {
  for (const theme of THEME_IDS) {
    const properties = resolveTheme({ theme }, DEFAULT_ENVIRONMENT).properties;
    expect(properties['--font-sans']).toBe(SANS_STACK);
    expect(properties['--font-display']).toBe(SANS_STACK);
    // system-ui directly after the Apple names, before Segoe UI, Roboto, Helvetica and Arial.
    expect(SANS_STACK.indexOf('system-ui')).toBeGreaterThan(SANS_STACK.indexOf('"SF Pro Text"'));
    for (const named of ['"Segoe UI"', 'Roboto', 'Helvetica', 'Arial']) {
      expect(SANS_STACK.indexOf('system-ui')).toBeLessThan(SANS_STACK.indexOf(named));
    }
    expect(properties['--font-mono']).toBe(
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    );
    for (const name of ['--font-sans', '--font-display', '--font-mono']) {
      expect(properties[name]).not.toMatch(/Paxeer|Pangram|JetBrains|Open Runde/i);
    }
  }
  // The library root takes the token stack, so body-level portals and the library draw in one typeface.
  const globalsSource = readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  expect(globalsSource).toMatch(/--font-ios:\s*var\(--font-sans\)/);
  expect(globalsSource).toMatch(/--font-material:\s*var\(--font-sans\)/);
  expect(globalsSource).toMatch(/body\s*{[^}]*font-family:\s*var\(--font-sans\)/);
  for (const file of ['globals.css', 'layout.tsx']) {
    const source = readFileSync(path.join(__dirname, '../app', file), 'utf8');
    expect(source).not.toMatch(/\.(?:otf|ttf|woff2?)\b|@font-face|as=["']font["']/i);
  }
}

// The wallet's own palette replaces the library's iOS surfaces: every colour token is a literal of
// the theme catalogue and no library slot is read through it any more (house palette order).
function ios_theme_surface_and_action_tokens_follow_the_house_palette() {
  const expected = {
    dark: {
      surface: {
        page: '#0A0C12',
        base: '#0A0C12',
        container: '#181C24',
        card: '#1F232C',
        control: '#2F333D',
        pressed: '#3E424C',
        'container-highest': '#4C505A',
        popover: '#1F232C',
      },
      raised: { sheet: '#1F232C', card: '#2F333D', control: '#3E424C', pressed: '#585C67' },
      action: {
        fill: '#2A68E6',
        'on-fill': '#FFFFFF',
        'fill-pressed': '#255CCA',
        text: '#8FA9FF',
        'primary-muted': 'rgba(79, 125, 255, 0.14)',
      },
      status: {
        success: '#2FD27D',
        danger: '#FF6A66',
        warning: '#F5B544',
        info: '#63B3ED',
        'success-container': '#213C37',
        'danger-container': '#3E2B33',
        'warning-container': '#3D372F',
        'info-container': '#293747',
      },
      canvas: '#0A0C12',
    },
    light: {
      surface: {
        page: '#F0F3F8',
        base: '#F0F3F8',
        container: '#F4F7FD',
        card: '#FFFFFF',
        control: '#E7EAEF',
        pressed: '#E1E4E9',
        'container-highest': '#CFD2D6',
        popover: '#F0F3F8',
      },
      raised: { sheet: '#F0F3F8', card: '#FFFFFF', control: '#E7EAEF', pressed: '#E1E4E9' },
      action: {
        fill: '#2B4FDA',
        'on-fill': '#FFFFFF',
        'fill-pressed': '#2646C0',
        text: '#294DDA',
        'primary-muted': 'rgba(43, 79, 218, 0.10)',
      },
      status: {
        success: '#087645',
        danger: '#C22C33',
        warning: '#945700',
        info: '#2C5282',
        'success-container': '#E7F4EE',
        'danger-container': '#FAEBEB',
        'warning-container': '#F8F0E6',
        'info-container': '#EAEEF3',
      },
      canvas: '#F0F3F8',
    },
  } as const;
  for (const theme of THEME_IDS) {
    const palette = themeCatalogue.themes[theme];
    const { properties, themeColor } = resolveTheme({ theme }, DEFAULT_ENVIRONMENT);
    expect(palette.colors.surface).toEqual(expected[theme].surface);
    expect(palette.colors.action).toEqual(expected[theme].action);
    expect(palette.colors.status).toEqual(expected[theme].status);
    expect(palette.canvas).toBe(expected[theme].canvas);
    expect(themeColor).toBe(palette.canvas);
    for (const [token, value] of Object.entries(expected[theme].surface)) {
      expect(properties[`--color-surface-${token}`]).toBe(value);
    }
    for (const [token, value] of Object.entries(expected[theme].action)) {
      expect(properties[`--color-action-${token}`]).toBe(value);
    }
    expect(palette.colors.raised).toEqual(expected[theme].raised);
    for (const [token, value] of Object.entries(expected[theme].raised)) {
      expect(properties[`--color-raised-${token}`]).toBe(value);
    }
    expect(properties['--color-action-control-fill']).toBe(expected[theme].action.fill);
    expect(properties['--color-action-text']).toBe(palette.colors.action.text);
    expect(properties['--color-control-accent']).toBe(palette.colors.action.text);
    // Earlier names stay and resolve to the roles.
    expect(properties['--color-action-primary']).toBe('var(--color-action-fill)');
    expect(properties['--color-action-on-primary']).toBe('var(--color-action-on-fill)');
    expect(properties['--color-surface-raised']).toBe('var(--color-surface-card)');
    expect(properties['--color-surface-overlay']).toBe('var(--color-surface-popover)');
    expect(properties['--elevation-card']).toBe('none');
    expect(properties['--elevation-sheet']).toBe('none');
    expect(properties['--elevation-float']).toBe(palette.shadow.float);
    for (const status of ['success', 'danger', 'warning', 'info'] as const) {
      expect(properties[`--color-status-${status}-muted`]).toBe(
        `var(--color-status-${status}-container)`
      );
      expect(properties[`--color-status-${status}-surface`]).toBe(
        `var(--color-status-${status}-container)`
      );
    }
    expect(properties['--color-action-primary-muted-surface']).toBe('var(--color-surface-control)');
    // No colour of the theme is read from a library slot any more.
    for (const name of Object.keys(properties).filter((name) => name.startsWith('--color-'))) {
      expect(properties[name], name).not.toMatch(/var\(--(?:color-ios|k-|shadow-ios)/);
    }
    for (const value of Object.values(palette.shadow)) {
      expect(value).not.toMatch(/var\(/);
    }
  }
  const tokens = themeCatalogue.properties;
  expect(tokens['--color-focus-ring']).toBe('var(--color-action-text)');
  expect(tokens['--offset-focus-ring']).toBe('0.125rem');
  expect(tokens['--color-qr-light']).toBe('#FFFFFF');
  expect(tokens['--color-qr-dark']).toBe('#000000');
  // The library's colour plugin is still the source the globals re-point onto the house tokens.
  expect(readFileSync(path.join(libraryRoot, 'plugin-colors.js'), 'utf8')).toContain(
    '...iosColors(hex)'
  );
  const globals = readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  for (const slot of [
    '--color-ios-dark-surface:',
    '--color-ios-dark-surface-1:',
    '--color-ios-dark-surface-2:',
    '--color-ios-dark-surface-variant:',
    '--k-color-primary:',
  ]) {
    expect(globals).toContain(slot);
  }
  expect(Object.keys(libraryProperties())).toContain('--color-ios-dark-surface-1');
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
    expect(app.classList.contains('safe-areas')).toBe(true);
    expect(app.style.display).toBe('contents');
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
  ios_theme_surface_and_action_tokens_follow_the_house_palette.name,
  ios_theme_surface_and_action_tokens_follow_the_house_palette
);
test(
  ios_theme_settings_offer_system_light_and_dark_alone.name,
  ios_theme_settings_offer_system_light_and_dark_alone
);

async function konstaLookOf(platform: string | null, interfaceName: string | null) {
  const html = document.documentElement;
  if (platform) html.dataset.platform = platform;
  else delete html.dataset.platform;
  if (interfaceName) html.dataset.interface = interfaceName;
  else delete html.dataset.interface;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<KonstaRoot>Wallet</KonstaRoot>));
    const app = container.querySelector<HTMLElement>('.k-app')!;
    return {
      look: app.dataset.konstaLook,
      ios: app.classList.contains('k-ios'),
      material: app.classList.contains('k-material'),
    };
  } finally {
    await act(async () => root.unmount());
    container.remove();
    delete html.dataset.platform;
    delete html.dataset.interface;
  }
}

test('library root is material on an Android phone', async () => {
  expect(await konstaLookOf('android', 'phone')).toEqual({
    look: 'material',
    ios: false,
    material: true,
  });
});

test('library root is iOS on any other phone', async () => {
  expect(await konstaLookOf('ios', 'phone')).toEqual({ look: 'ios', ios: true, material: false });
  expect(await konstaLookOf(null, null)).toEqual({ look: 'ios', ios: true, material: false });
});

test('library root is iOS without touch effects on the desktop interface, whatever the platform', async () => {
  expect(await konstaLookOf('android', 'desktop')).toEqual({
    look: 'desktop',
    ios: true,
    material: false,
  });
});

async function library_glass_has_no_hover_highlight_after_a_pointer_press() {
  const html = document.documentElement;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    for (const interfaceName of ['phone', 'desktop']) {
      html.dataset.interface = interfaceName;
      html.dataset.platform = 'ios';
      await act(async () =>
        root.render(
          <KonstaRoot>
            <Glass data-testid="glass">Wallet</Glass>
          </KonstaRoot>
        )
      );
      const glass = container.querySelector<HTMLElement>('[data-testid="glass"]')!;
      await act(async () => {
        glass.dispatchEvent(new Event('pointerenter'));
        glass.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        glass.dispatchEvent(new Event('pointerup', { bubbles: true }));
      });
      expect(glass.children).toHaveLength(0);
      expect(glass.style.scale).toBe('');
    }
  } finally {
    await act(async () => root.unmount());
    container.remove();
    delete html.dataset.interface;
    delete html.dataset.platform;
  }
}

test(
  library_glass_has_no_hover_highlight_after_a_pointer_press,
  library_glass_has_no_hover_highlight_after_a_pointer_press
);
