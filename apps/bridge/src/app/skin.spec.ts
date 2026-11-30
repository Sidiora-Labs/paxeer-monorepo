import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { Card } from '../components/ui/card';

const bridgeRoot = fileURLToPath(new URL('../../', import.meta.url));
const explorerRoot = join(bridgeRoot, '../explorer/toolkit/theme/foundations');
const theme = readFileSync(join(bridgeRoot, 'src/app/dx-theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const colourRoles = {
  background: 'canvas',
  foreground: 'textPrimary',
  container: 'surface',
  'container-high': 'raised',
  'container-higher': 'raised',
  'container-highest': 'raised',
  card: 'surface',
  'card-foreground': 'textPrimary',
  popover: 'raised',
  'popover-foreground': 'textPrimary',
  primary: 'accent',
  'primary-foreground': 'onAccent',
  secondary: 'surface',
  'secondary-foreground': 'textPrimary',
  muted: 'surface',
  'muted-foreground': 'textSecondary',
  accent: 'accentSoft',
  'accent-foreground': 'textPrimary',
  destructive: 'negative',
  'destructive-foreground': 'onAccent',
  'destructive-container': 'negativeSoft',
  success: 'positive',
  'success-container': 'positiveSoft',
  warning: 'warning',
  'warning-container': 'warningSoft',
  info: 'accent',
  'info-container': 'accentSoft',
  border: 'hairline',
  'border-strong': 'borderStrong',
  'outline-variant': 'hairline',
  input: 'borderStrong',
  ring: 'accent',
  'chart-1': 'accent',
  'chart-2': 'positive',
  'chart-3': 'warning',
  'chart-4': 'negative',
  'chart-5': 'textSecondary',
  sidebar: 'surface',
  'sidebar-foreground': 'textPrimary',
  'sidebar-primary': 'accent',
  'sidebar-primary-foreground': 'onAccent',
  'sidebar-accent': 'accentSoft',
  'sidebar-accent-foreground': 'textPrimary',
  'sidebar-border': 'hairline',
  'sidebar-ring': 'accent',
} as const;

const rampSources = {
  blue: [ 'info-container', 'info' ],
  green: [ 'success-container', 'success' ],
  grey: [ 'muted', 'border-strong', 'input', 'muted-foreground', 'foreground' ],
  pink: [ 'destructive-container', 'destructive' ],
  purple: [ 'info-container', 'info' ],
  red: [ 'destructive-container', 'destructive' ],
  yellow: [ 'warning-container', 'warning' ],
} as const;

function declarations(source: string): Record<string, string> {
  return Object.fromEntries(Array.from(source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g), ([ , token, value ]) => [ token, value.trim() ]));
}

function block(selector: string, source = theme): string {
  const found = Array.from(source.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    .find(([ , header ]) => header.trim().replace(/\s+/g, ' ') === selector);
  expect(found, selector).toBeDefined();
  if (!found) throw new Error(`Missing CSS block: ${ selector }`);
  return found[2];
}

function normalize(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

function paletteRoles(scheme: 'light' | 'dark'): Record<string, string> {
  const palette = readFileSync(join(explorerRoot, 'palette.ts'), 'utf8');
  const body = palette.match(new RegExp(`const ${ scheme.toUpperCase() }_ROLES = \\{([\\s\\S]*?)\\n\\};`));
  expect(body).not.toBeNull();
  if (!body) throw new Error(`Missing palette: ${ scheme }`);
  const roles = Object.fromEntries(Array.from(body[1].matchAll(/(\w+):\s*'([^']+)'/g), ([ , role, value ]) => [ role, value ]));
  expect(Object.keys(roles)).toHaveLength(20);
  expect(roles.hairline).toMatch(/^rgba\(/);
  return roles;
}

function bridge_colours_are_roles_of_the_explorer_palette() {
  const light = declarations(block(':root, .light'));
  const dark = declarations(block('.dark'));
  const adaptive = declarations(block(':root, .light, .dark'));
  const pairs = [ ...Object.keys(colourRoles), 'overlay' ];

  for (const scheme of [ 'light', 'dark' ] as const) {
    const roles = paletteRoles(scheme);
    expect(Object.keys(light).filter((token) => token.endsWith(`-${ scheme }`)).sort())
      .toEqual(pairs.map((token) => `--${ token }-${ scheme }`).sort());
    for (const [ token, role ] of Object.entries(colourRoles)) {
      expect(normalize(light[`--${ token }-${ scheme }`]), `${ token }: ${ scheme } ${ role }`).toBe(normalize(roles[role]));
      expect(light[`--${ token }`]).toBe(`var(--${ token }-light)`);
      expect(dark[`--${ token }`]).toBe(`var(--${ token }-dark)`);
      expect(adaptive[`--${ token }`]).toBe(`light-dark(var(--${ token }-light), var(--${ token }-dark))`);
      expect(declarations(block('@theme inline'))[`--color-${ token }`]).toBe(`var(--${ token })`);
    }
    expect(light[`--overlay-${ scheme }`]).toBe(`color-mix(in srgb, var(--foreground-${ scheme }) 40%, transparent)`);
  }
  expect(light['--overlay']).toBe('var(--overlay-light)');
  expect(dark['--overlay']).toBe('var(--overlay-dark)');
  expect(adaptive['--overlay']).toBe('light-dark(var(--overlay-light), var(--overlay-dark))');

  for (const [ colour, sources ] of Object.entries(rampSources)) {
    const expected = colour === 'grey' ? sources.map((source) => `var(--${ source })`) : [
      `var(--${ sources[0] })`,
      `color-mix(in srgb, var(--${ sources[0] }) 65%, var(--${ sources[1] }))`,
      `var(--${ sources[1] })`,
      `var(--${ sources[1] })`,
      'var(--foreground)',
    ];
    expected.forEach((value, index) => expect(light[`--dx-${ colour }-${ index + 1 }`]).toBe(value));
  }

  const accentLight = declarations(block('.accent-dx-gradient'));
  const accentDark = declarations(block('.dark.accent-dx-gradient, .accent-dx-gradient .dark'));
  for (const token of [ 'primary', 'primary-foreground', 'ring' ]) {
    expect(accentLight[`--${ token }`]).toBe(`var(--${ token }-light)`);
    expect(accentDark[`--${ token }`]).toBe(`var(--${ token }-dark)`);
  }
  expect(accentLight['--primary-fill']).toBe('linear-gradient(90deg, var(--primary), var(--primary))');
  expect(accentLight['--sidebar-primary']).toBe('var(--primary)');
  expect(accentLight['--sidebar-primary-foreground']).toBe('var(--primary-foreground)');

  const allowed = new Set([ ...Object.values(paletteRoles('light')), ...Object.values(paletteRoles('dark')) ].map(normalize));
  const literals = Array.from(theme.matchAll(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi), ([ literal ]) => literal);
  expect(literals.length).toBeGreaterThan(0);
  for (const literal of literals) expect(allowed.has(normalize(literal)), literal).toBe(true);
  const colourDeclarations = theme.matchAll(/(?:^|[;{}])\s*(?:color|background(?:-color)?|border(?:-[a-z]+)?-color|outline-color|scrollbar-color|fill|stroke)\s*:\s*([^;{}]+)/g);
  for (const [ , value ] of colourDeclarations) {
    if (value.trim() === 'oklch(var(--token-lightness) var(--token-chroma) var(--token-hue, 0))') continue;
    const keywords = value.replace(/var\(--[\w-]+\)/g, '').trim();
    expect(keywords, value).toMatch(/^(?:|transparent|currentColor|none)$/);
  }
  expect(theme).toContain('background-color: oklch(var(--token-lightness) var(--token-chroma) var(--token-hue, 0))');
  expect(declarations(theme)['--token-ink']).toBe(paletteRoles('light').onAccent);
  expect(declarations(theme)['--mask-ink']).toBe('var(--foreground)');
  expect(declarations(theme)['--icon-fill']).toBe('var(--primary)');
  expect(declarations(theme)['--icon-ink']).toBe('var(--primary-foreground)');
  expect(declarations(theme)['--scrollbar-thumb']).toBe('var(--muted-foreground)');
  expect(declarations(theme)['--scrollbar-thumb-hover']).toBe('var(--foreground)');
  expect(declarations(theme)['--scrollbar-thumb-active']).toBe('var(--foreground)');
}

function bridge_radii_and_shadows_follow_the_explorer_theme() {
  const borders = readFileSync(join(explorerRoot, 'borders.ts'), 'utf8');
  const shadows = readFileSync(join(explorerRoot, 'shadows.ts'), 'utf8');
  const tokens = declarations(block('@theme inline'));
  for (const step of [ 'xs', 'sm', 'md', 'lg', 'xl', '2xl' ]) {
    const radius = borders.match(new RegExp(`(?:^|\\n)\\s*['"]?${ step }['"]?: \\{ value: '([^']+)' \\}`));
    expect(radius, step).not.toBeNull();
    expect(tokens[`--radius-${ step }`]).toBe(radius?.[1]);
  }
  expect(tokens['--radius-token-square']).toBe('30%');
  expect(tokens['--radius-token-tag']).toBe('0.3125rem');
  const card = shadows.match(/card: \{ value: '([^']+)' \}/);
  const overlay = shadows.match(/overlay: \{ value: '([^']+)' \}/);
  expect(card?.[1]).toBe('none');
  expect(overlay?.[1]).toBe('0 0 0 1px {colors.hairline}');
  const shadowTokens = Array.from(theme.matchAll(/--shadow-[\w-]+:\s*([^;]+);/g), ([ , value ]) => value.trim());
  expect(shadowTokens).toHaveLength(4);
  for (const value of shadowTokens) expect(value).toBe(overlay?.[1].replace('{colors.hairline}', 'var(--border)'));
  expect(colourRoles.border).toBe('hairline');

  const boxShadows = Array.from(theme.matchAll(/\bbox-shadow:\s*([^;]+);/g), ([ , value ]) => value.trim());
  expect(boxShadows).toEqual([
    '0 0 0 var(--focus-width) var(--background),\n      0 0 0 calc(var(--focus-width) * 2) var(--ring)',
    '0 0 0 var(--field-ring-width) var(--outline-variant)',
    '0 0 0 var(--field-ring-width) color-mix(in srgb, var(--destructive) 14%, transparent)',
    '0 0 0 var(--field-ring-width) var(--outline-variant)',
    'var(--shadow-float)',
    'var(--shadow-subtle)',
  ]);
  for (const variant of [ 'outline', 'tonal', 'elevated' ] as const) {
    const markup = renderToStaticMarkup(createElement(Card, { variant }));
    expect(markup).toContain(`data-variant="${ variant }"`);
    expect(markup).not.toMatch(/shadow-(?:float|subtle)/);
    if (variant === 'elevated') expect(markup).toContain(`shadow-${ card?.[1] }`);
  }
}

function sourceFiles(directory: string): Array<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [ path ];
  });
}

function bridge_layout_loads_the_two_families_of_the_explorer() {
  const typography = readFileSync(join(explorerRoot, 'typography.ts'), 'utf8');
  const bodyFamily = typography.match(/BODY_TYPEFACE = [^;]*\?\? '([^,']+)/)?.[1];
  const monoFamily = typography.match(/MONO_TYPEFACE = '"([^"]+)"/)?.[1];
  expect(bodyFamily).toBeDefined();
  expect(monoFamily).toBeDefined();
  const layout = readFileSync(join(bridgeRoot, 'src/app/layout.tsx'), 'utf8');
  const globals = readFileSync(join(bridgeRoot, 'src/app/globals.css'), 'utf8');
  expect(layout).toContain(`import { ${ bodyFamily }, ${ monoFamily?.replace(/ /g, '_') } } from 'next/font/google'`);
  for (const [ family, instance, variable, stack, fallback ] of [
    [ bodyFamily, 'inter', '--font-inter', 'sans', 'ui-sans-serif, system-ui, sans-serif' ],
    [ monoFamily, 'jetbrainsMono', '--font-jetbrains-mono', 'mono', 'ui-monospace, SFMono-Regular, Menlo, monospace' ],
  ]) {
    expect(layout).toContain(`const ${ instance } = ${ family?.replace(/ /g, '_') }({`);
    const options = layout.match(new RegExp(`const ${ instance } = \\w+\\(\\{([\\s\\S]*?)\\}\\)`))?.[1];
    expect(options).toContain(`variable: '${ variable }'`);
    expect(options).toMatch(/subsets:\s*\[\s*'latin'\s*\]/);
    expect(options).toContain('display: \'swap\'');
    expect(layout).toContain(`${ instance }.variable }`);
    expect(declarations(globals)[`--font-${ stack }`]).toBe(`var(${ variable }), "${ family }", ${ fallback }`);
    expect(theme).not.toContain(`--font-${ stack }:`);
  }
  expect(globals).toContain('font-family: var(--font-sans)');
  for (const path of sourceFiles(join(bridgeRoot, 'src'))) {
    expect(readFileSync(path, 'utf8'), path).not.toMatch(/\bG[e]ist(?:[ _-]Mono)?\b|\bGoogle\s+Sans(?:\s+(?:Flex|Code))?\b/i);
  }
}

test(bridge_colours_are_roles_of_the_explorer_palette.name, bridge_colours_are_roles_of_the_explorer_palette);
test(bridge_radii_and_shadows_follow_the_explorer_theme.name, bridge_radii_and_shadows_follow_the_explorer_theme);
test(bridge_layout_loads_the_two_families_of_the_explorer.name, bridge_layout_loads_the_two_families_of_the_explorer);
