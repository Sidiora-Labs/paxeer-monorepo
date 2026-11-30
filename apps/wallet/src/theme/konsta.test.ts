import { expect, test } from 'vitest';
import { ACCENT_IDS, DEFAULT_SELECTION, THEME_IDS } from './catalogue';
import { KONSTA_BRIDGE } from './konsta';
import { resolveTheme } from './resolve';
import { DEFAULT_ENVIRONMENT } from './schema';
import { themeStyleSheet } from './styles';

function konsta_bridge_leads_both_surface_families_to_the_wallet_tokens() {
  const surfaces = {
    surface: 'base',
    'surface-1': 'raised',
    'surface-2': 'card',
    'surface-3': 'raised',
    'surface-variant': 'control',
    'surface-1-shade': 'base',
    'surface-1-tint': 'control',
  } as const;
  for (const family of ['light', 'dark'] as const) {
    for (const [surface, token] of Object.entries(surfaces)) {
      const name = `--color-ios-${family}-${surface}` as keyof typeof KONSTA_BRIDGE;
      expect(KONSTA_BRIDGE[name], name).toBe(`var(--color-surface-${token})`);
    }
    expect(KONSTA_BRIDGE[`--color-ios-${family}-glass`]).toBe('var(--color-overlay-nav)');
  }
  expect(KONSTA_BRIDGE['--k-hairline-color']).toBe('var(--color-border-subtle)');
  for (const name of [
    '--color-primary',
    '--k-color-primary',
    '--color-ios-primary',
    '--k-color-ios-primary',
    '--color-md-dark-primary',
    '--k-color-md-dark-primary',
  ] as const) {
    expect(KONSTA_BRIDGE[name], name).toBe('var(--color-action-primary)');
  }
  for (const prefix of ['--color-ios-primary-', '--k-color-ios-primary-'] as const) {
    expect(KONSTA_BRIDGE[`${prefix}shade`]).toBe(
      'color-mix(in srgb, var(--color-action-primary) 85%, var(--color-surface-base))'
    );
    expect(KONSTA_BRIDGE[`${prefix}tint`]).toBe(
      'color-mix(in srgb, var(--color-action-primary) 85%, var(--color-text-strong))'
    );
  }
}

function konsta_bridge_values_name_only_tokens_that_every_theme_resolves() {
  expect(THEME_IDS).toHaveLength(4);
  expect(ACCENT_IDS.length).toBeGreaterThan(0);
  expect(Object.keys(KONSTA_BRIDGE).length).toBeGreaterThan(0);
  for (const theme of THEME_IDS) {
    for (const accent of ACCENT_IDS) {
      const resolved = resolveTheme({ ...DEFAULT_SELECTION, theme, accent }, DEFAULT_ENVIRONMENT);
      for (const [name, value] of Object.entries(KONSTA_BRIDGE)) {
        expect(value.trim(), name).not.toBe('');
        const variables = [...value.matchAll(/var\((--[a-z0-9-]+)\)/g)];
        expect(variables.length, name).toBeGreaterThan(0);
        for (const [, variable] of variables) {
          expect(
            Object.hasOwn(resolved.properties, variable),
            `${theme}/${accent}: ${name} → ${variable}`
          ).toBe(true);
          expect(resolved.properties[variable].trim(), variable).not.toBe('');
        }
      }
    }
  }
}

function konsta_bridge_holds_no_colour_literal() {
  const reference = /^var\(--[a-z0-9-]+\)$/;
  const mixture =
    /^color-mix\(in srgb, var\(--color-action-primary\) (\d+)%, var\(--(?:color-surface-base|color-text-strong)\)\)$/;
  for (const [name, value] of Object.entries(KONSTA_BRIDGE)) {
    expect(value, name).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(value, name).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    const mix = mixture.exec(value);
    expect(reference.test(value) || mix !== null, name).toBe(true);
    if (mix) {
      expect(Number(mix[1]), name).toBeGreaterThan(0);
      expect(Number(mix[1]), name).toBeLessThan(100);
    }
  }
}

function theme_style_sheet_carries_the_konsta_bridge() {
  const sheet = themeStyleSheet();
  const declarations = [...sheet.matchAll(/(?:\{|;)(--[a-z0-9-]+):([^;}]+)/g)];
  for (const [name, value] of Object.entries(KONSTA_BRIDGE)) {
    expect(
      declarations.filter(([, property]) => property === name),
      name
    ).toEqual([expect.arrayContaining([name, value])]);
  }
  const dark = resolveTheme(DEFAULT_SELECTION, DEFAULT_ENVIRONMENT).properties;
  const light = resolveTheme(
    { ...DEFAULT_SELECTION, theme: 'light' },
    DEFAULT_ENVIRONMENT
  ).properties;
  const root = /:root\{([^}]+)\}/.exec(sheet);
  expect(root).not.toBeNull();
  expect(
    Object.fromEntries(
      root![1].split(';').map((declaration) => {
        const colon = declaration.indexOf(':');
        return [declaration.slice(0, colon), declaration.slice(colon + 1)];
      })
    )
  ).toEqual(dark);
  const lightRules =
    /@media\(prefers-color-scheme:light\)\{:root:not\(\[data-theme\]\)\{([^}]+)\}\}/.exec(sheet);
  const pairedRules =
    /@supports\(color:light-dark\(white,black\)\)\{:root:not\(\[data-theme\]\)\{([^}]+)\}\}/.exec(
      sheet
    );
  expect(lightRules).not.toBeNull();
  expect(pairedRules).not.toBeNull();
  for (const [name, value] of Object.entries(light)) {
    if (name.startsWith('--color-') || name.startsWith('--elevation-')) {
      expect(lightRules![1].split(';'), name).toContain(`${name}:${value}`);
    }
    if (name.startsWith('--color-') && value !== dark[name]) {
      expect(pairedRules![1].split(';'), name).toContain(
        `${name}:light-dark(${value},${dark[name]})`
      );
    }
  }
}

test(
  konsta_bridge_leads_both_surface_families_to_the_wallet_tokens.name,
  konsta_bridge_leads_both_surface_families_to_the_wallet_tokens
);
test(
  konsta_bridge_values_name_only_tokens_that_every_theme_resolves.name,
  konsta_bridge_values_name_only_tokens_that_every_theme_resolves
);
test(konsta_bridge_holds_no_colour_literal.name, konsta_bridge_holds_no_colour_literal);
test(theme_style_sheet_carries_the_konsta_bridge.name, theme_style_sheet_carries_the_konsta_bridge);
