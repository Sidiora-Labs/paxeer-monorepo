import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import globalCss from '../globalCss';
import { recipe as badgeRecipe } from '../recipes/badge.recipe';
import { recipe as buttonRecipe } from '../recipes/button.recipe';
import { recipe as dialogRecipe } from '../recipes/dialog.recipe';
import { recipe as inputRecipe } from '../recipes/input.recipe';
import { recipe as tableRecipe } from '../recipes/table.recipe';
import { recipe as tabsRecipe } from '../recipes/tabs.recipe';
import { radii } from './borders';
import colors, { resolveTheme } from './colors';
import semanticTokens from './semanticTokens';
import shadows from './shadows';
import { fonts, textStyles } from './typography';

const PRESETS = [ 'configs/envs/paxeer-x.env', 'configs/envs/paxeer-x-dev.env' ];

function walk(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (typeof node !== 'object' || node === null) {
      throw new Error(`"${ path }" stops at "${ key }": the branch above it is not an object`);
    }
    return (node as Record<string, unknown>)[key];
  }, source);
}

function value(source: unknown, path: string): string {
  const token = walk(source, path);

  if (typeof token !== 'object' || token === null || typeof (token as { value?: unknown }).value !== 'string') {
    throw new Error(`"${ path }" is not a token with a string value`);
  }

  return (token as { value: string }).value;
}

// A theme token may point at another token of the base palette, e.g. "{colors.gray.900}".
function resolve(raw: string): string {
  const reference = /^\{colors\.(.+)\}$/.exec(raw);

  return reference ? resolve(value(colors, reference[1])) : raw;
}

function color(path: string): string {
  return resolve(value(colors.theme, path));
}

function leaves(node: unknown, prefix: string): Array<[string, string]> {
  if (typeof node !== 'object' || node === null) {
    return [];
  }

  const record = node as Record<string, unknown>;

  if (typeof record.value === 'string') {
    return [ [ prefix, record.value ] ];
  }

  return Object.entries(record).flatMap(([ key, child ]) => leaves(child, prefix ? `${ prefix }.${ key }` : key));
}

function readPreset(path: string): Record<string, string> {
  const line = fs.readFileSync(path, 'utf-8')
    .split('\n')
    .find((entry) => entry.startsWith('NEXT_PUBLIC_COLOR_THEME_OVERRIDES='));

  if (!line) {
    throw new Error(`${ path } declares no NEXT_PUBLIC_COLOR_THEME_OVERRIDES`);
  }

  const overrides = JSON.parse(line.slice('NEXT_PUBLIC_COLOR_THEME_OVERRIDES='.length).replace(/'/g, '"')) as Record<string, unknown>;

  return Object.fromEntries(leaves(resolveTheme(overrides), ''));
}

describe('product colour tokens', () => {
  it('carries the accent primary button and its hover', function carriesAccentPrimaryButtonAndHover() {
    expect(color('button.primary._light')).toBe('#2B4FDA');
    expect(color('button.primary.text._light')).toBe('#FFFFFF');
    expect(color('button.primary.hover._light')).toBe('#2B4FDA');
    expect(color('button.primary._dark')).toBe('#87A8FF');
    expect(color('button.primary.text._dark')).toBe('#0B0C10');
  });

  it('carries the accent with its strong and soft variants', function carriesAccentVariants() {
    expect(color('accent.primary._light')).toBe('#2B4FDA');
    expect(color('accent.strong._light')).toBe('#2B4FDA');
    expect(color('accent.soft._light')).toBe('#EAF0FF');
    expect(color('link.primary._light')).toBe('#2B4FDA');
    expect(color('hover._light')).toBe('#2B4FDA');
    expect(color('accent.primary._dark')).toBe('#87A8FF');
  });

  it('carries the page background and the two surfaces', function carriesPageBackgroundAndSurfaces() {
    expect(color('bg.primary._light')).toBe('#F7F8FA');
    expect(color('bg.surface._light')).toBe('#FFFFFF');
    expect(color('bg.sunken._light')).toBe('#EDF0F5');
    expect(color('bg.overlay._light')).toBe('#EDF0F5');
    expect(color('bg.primary._dark')).toBe('#0B0C10');
    expect(color('bg.surface._dark')).toBe('#111319');
    expect(color('bg.sunken._dark')).toBe('#1D222D');
  });

  it('carries the two border tones', function carriesBorderTones() {
    expect(color('border.divider._light')).toBe('#DFE4EC');
    expect(color('border.strong._light')).toBe('rgba(16,18,24,0.55)');
    expect(color('border.divider._dark')).toBe('#303645');
  });

  it('carries the three text tones', function carriesTextTones() {
    expect(color('text.primary._light')).toBe('#0E1016');
    expect(color('text.secondary._light')).toBe('#4B5262');
    expect(color('text.muted._light')).toBe('#59657A');
    expect(color('text.primary._dark')).toBe('#F2F4F8');
    expect(color('text.secondary._dark')).toBe('#A0A8B8');
  });

  it('carries the success, destructive and warning pairs', function carriesFeedbackPairs() {
    expect(color('feedback.success.fg._light')).toBe('#06663D');
    expect(color('feedback.success.bg._light')).toBe('#E1F6EC');
    expect(color('feedback.error.fg._light')).toBe('#B32333');
    expect(color('feedback.error.bg._light')).toBe('#FDE9EB');
    expect(color('feedback.warning.fg._light')).toBe('#824B00');
    expect(color('feedback.warning.bg._light')).toBe('#FFF2D9');
  });

  it('resolves every token in both appearances', function resolvesTokensInBothAppearances() {
    const paths = leaves(colors.theme, '').map(([ path ]) => path);
    const appearances = paths.filter((path) => path.endsWith('._light'));

    expect(appearances.length).toBeGreaterThan(0);

    const unpaired = appearances.filter((path) => !paths.includes(path.replace(/\._light$/, '._dark')));
    const unresolved = paths.filter((path) => !/\S/.test(color(path)));

    expect(unpaired).toEqual([]);
    expect(unresolved).toEqual([]);
  });
});

describe('product shape tokens', () => {
  it('carries the product radii', function carriesProductRadii() {
    expect(value(radii, 'xs')).toBe('6px');
    expect(value(radii, 'sm')).toBe('6px');
    expect(value(radii, 'base')).toBe('6px');
    expect(value(radii, 'md')).toBe('8px');
    expect(value(radii, 'lg')).toBe('8px');
    expect(value(radii, 'xl')).toBe('8px');
    expect(value(radii, '2xl')).toBe('8px');
    expect(value(radii, 'full')).toBe('999px');
  });

  it('gives the card and overlay distinct shadows', function carriesProductElevation() {
    expect(value(shadows, 'card')).toBe('0 2px 6px rgba(12,24,48,0.04)');
    expect(value(shadows, 'overlay')).toBe('0 6px 20px rgba(12,24,48,0.16)');
  });

  it('sets the headings at the product weight and tracking on the line boxes the pills read', function carriesHeadingTypography() {
    expect(walk(textStyles, 'heading.xl.value')).toMatchObject({ fontSize: '2rem', fontWeight: 'medium', letterSpacing: '-0.01067em' });
    expect(walk(textStyles, 'heading.md.value')).toMatchObject({ lineHeight: '1.5rem', fontWeight: 'medium' });
    expect(walk(textStyles, 'text.sm.value')).toMatchObject({ lineHeight: '1.25rem', letterSpacing: '0.01143em' });
    expect(walk(textStyles, 'text.xs.value')).toMatchObject({ lineHeight: '1rem', letterSpacing: '0.00917em' });
  });

  it('carries the product fallback typefaces on both font tokens', function carriesFallbackTypefaces() {
    expect(value(fonts, 'heading')).toContain('ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif');
    expect(value(fonts, 'body')).toContain('ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif');
  });
});

describe('semantic tokens', () => {
  it('routes the foundations at the product tokens', function routesFoundationsAtProductTokens() {
    expect(walk(semanticTokens, 'colors.bg.surface.value')).toEqual({
      _light: '{colors.theme.bg.surface._light}',
      _dark: '{colors.theme.bg.surface._dark}',
    });
    expect(walk(semanticTokens, 'colors.border.strong.value')).toEqual({
      _light: '{colors.theme.border.strong._light}',
      _dark: '{colors.theme.border.strong._dark}',
    });
    expect(walk(semanticTokens, 'colors.heading.DEFAULT.value')).toEqual({ _light: '{colors.text.primary}', _dark: '{colors.text.primary}' });
    expect(walk(semanticTokens, 'colors.text.error.value')).toEqual({ _light: '{colors.feedback.error.fg}', _dark: '{colors.feedback.error.fg}' });
  });

  it('routes the components at the product tokens', function routesComponentsAtProductTokens() {
    expect(walk(semanticTokens, 'colors.button.solid.bg.hover.value')).toEqual({
      _light: '{colors.theme.button.primary.hover._light}',
      _dark: '{colors.theme.button.primary.hover._dark}',
    });
    expect(walk(semanticTokens, 'colors.dialog.bg.DEFAULT.value')).toEqual({ _light: '{colors.bg.overlay}', _dark: '{colors.bg.overlay}' });
    expect(walk(semanticTokens, 'colors.input.bg.DEFAULT.value')).toEqual({ _light: '{colors.bg.surface}', _dark: '{colors.bg.surface}' });
    expect(walk(semanticTokens, 'colors.input.border.focus.value')).toEqual({ _light: '{colors.accent.strong}', _dark: '{colors.accent.strong}' });
    expect(walk(semanticTokens, 'colors.badge.green.bg.value')).toEqual({ _light: '{colors.feedback.success.bg}', _dark: '{colors.feedback.success.bg}' });
    expect(walk(semanticTokens, 'colors.badge.red.fg.value')).toEqual({ _light: '{colors.feedback.error.fg}', _dark: '{colors.feedback.error.fg}' });
    expect(walk(semanticTokens, 'colors.badge.orange.bg.value')).toEqual({ _light: '{colors.feedback.warning.bg}', _dark: '{colors.feedback.warning.bg}' });
    expect(walk(semanticTokens, 'colors.badge.purple.bg.value')).toEqual({
      _light: '{colors.datavis.purple.lowest}',
      _dark: '{colors.datavis.purple.highest}',
    });
    expect(walk(semanticTokens, 'colors.card.border.value')).toEqual({ _light: '{colors.hairline}', _dark: '{colors.hairline}' });
    expect(walk(semanticTokens, 'colors.header.sticky.bg.value')).toEqual({ _light: '{colors.headerBar}', _dark: '{colors.headerBar}' });
    expect(walk(semanticTokens, 'colors.table.row.hover.value')).toEqual({ _light: '{colors.raised}', _dark: '{colors.raised}' });
    expect(walk(semanticTokens, 'shadows.popover.DEFAULT.value')).toEqual({
      _light: '{shadows.overlay}',
      _dark: '{shadows.dark-lg}',
    });
  });
});

describe('global styles and recipes', () => {
  it('dresses the page from the theme', function dressesPageFromTheme() {
    expect(walk(globalCss, 'body.bg')).toBe('global.body.bg');
    expect(walk(globalCss, 'body.color')).toBe('global.body.fg');
    expect(walk(globalCss, 'body.fontFamily')).toBe('body');
  });

  it('makes the primary button a pill that hovers on the product tone', function stylesPrimaryButton() {
    expect(walk(buttonRecipe, 'base.borderRadius')).toBe('full');
    expect(walk(buttonRecipe, 'variants.variant.solid.bg')).toBe('button.solid.bg');
    expect(walk(buttonRecipe, 'variants.variant.solid._hover.bg')).toBe('button.solid.bg.hover');
    expect(walk(buttonRecipe, 'variants.variant.solid._expanded.bg')).toBe('button.solid.bg.hover');
    expect(walk(buttonRecipe, 'variants.size.md.borderRadius')).toBe('full');
  });

  it('dresses the fields, tables, tabs, badges and dialogs from the theme', function stylesComponentsFromTheme() {
    expect(walk(inputRecipe, 'base.borderRadius')).toBe('control');
    expect(walk(inputRecipe, 'variants.variant.outline.borderWidth')).toBe('var(--chakra-border-widths-1)');
    expect(walk(inputRecipe, 'variants.variant.outline._focus.boxShadow')).toBe('overlay');
    expect(walk(tableRecipe, 'variants.variant.line.row.bg')).toBe('surface');
    expect(walk(tableRecipe, 'variants.variant.line.columnHeader.bg')).toBe('surface');
    expect(walk(tableRecipe, 'variants.variant.line.columnHeader.height')).toBe('46px');
    expect(walk(tabsRecipe, 'variants.variant.solid.trigger.borderRadius')).toBe('control');
    expect(walk(badgeRecipe, 'base.borderRadius')).toBe('pill');
    expect(walk(badgeRecipe, 'base.fontWeight')).toBe('medium');
    expect(walk(dialogRecipe, 'base.content.boxShadow')).toBe('overlay');
    expect(walk(dialogRecipe, 'base.content.borderRadius')).toBe('lg');
  });
});

describe('the Paxeer X presets', () => {
  it.each(PRESETS)('preset %s resolves to the current theme', function declaresPresetColours(path) {
    const preset = readPreset(path);
    const declared = leaves(colors.theme, '');

    expect(declared.length).toBeGreaterThan(0);

    const undeclared = declared
      .map(([ tokenPath ]) => tokenPath)
      .filter((tokenPath) => preset[tokenPath] === undefined);
    const drifted = declared
      .map(([ tokenPath ]) => tokenPath)
      .filter((tokenPath) => preset[tokenPath] !== undefined)
      .filter((tokenPath) => preset[tokenPath].toLowerCase() !== color(tokenPath).toLowerCase());

    expect(undeclared).toEqual([]);
    expect(drifted).toEqual([]);
  });

  it.each(PRESETS)('preset %s points the marks at the product and declares no type family', function declaresPresetMarksWithoutTypeFamily(path) {
    const preset = fs.readFileSync(path, 'utf-8');

    expect(preset).toContain('NEXT_PUBLIC_NETWORK_LOGO=file:///app/public/static/paxeer-x/logo.svg');
    expect(preset).toContain('NEXT_PUBLIC_NETWORK_LOGO_DARK=file:///app/public/static/paxeer-x/logo-dark.svg');
    expect(preset).toContain('NEXT_PUBLIC_NETWORK_ICON=file:///app/public/static/paxeer-x/icon.svg');
    expect(preset).toContain('NEXT_PUBLIC_NETWORK_ICON_DARK=file:///app/public/static/paxeer-x/icon-dark.svg');
    expect(preset).not.toMatch(/^NEXT_PUBLIC_FONT_FAMILY/m);
    expect(preset).not.toMatch(/^NEXT_PUBLIC_COLOR_THEME_DEFAULT/m);
  });
});
