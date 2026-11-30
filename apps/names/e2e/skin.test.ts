import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const foundations = new URL('../../explorer/toolkit/theme/foundations/', import.meta.url);
const stylesheet = new URL('../src/app/globals.css', import.meta.url);

const colourRoles = {
  '--color-page': 'canvas',
  '--color-surface': 'surface',
  '--color-surface-muted': 'surface',
  '--color-surface-raised': 'raised',
  '--color-ink': 'textPrimary',
  '--color-ink-muted': 'textSecondary',
  '--color-ink-subtle': 'textMuted',
  '--color-border': 'hairline',
  '--color-border-strong': 'borderStrong',
  '--color-accent': 'accent',
  '--color-accent-strong': 'accent',
  '--color-accent-contrast': 'onAccent',
  '--color-success': 'positive',
  '--color-success-surface': 'positiveSoft',
  '--color-danger': 'negative',
  '--color-danger-surface': 'canvas',
  '--color-focus': 'accent',
};

function paletteRoles(source: string, scheme: 'LIGHT' | 'DARK'): Record<string, string> {
  const block = source.match(new RegExp(`const ${scheme}_ROLES = \\{([\\s\\S]*?)\\n\\};`));
  assert.ok(block, `${scheme} palette roles exist`);
  const roles = Object.fromEntries(
    [...block[1]!.matchAll(/(\w+):\s*'([^']+)'/g)].map(([, role, value]) => [role, value])
  );
  assert.ok(Object.keys(roles).length > 0);
  return roles;
}

function declarations(source: string): Record<string, string> {
  return Object.fromEntries(
    [...source.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, token, value]) => [token, value!.trim()])
  );
}

function styleBlocks(source: string, selector: string): string[] {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, prelude]) => prelude!.trim() === selector)
    .map(([, , body]) => body!);
}

function styleBlock(source: string, selector: string): string {
  const blocks = styleBlocks(source, selector);
  assert.equal(blocks.length, 1, `${selector} has one declaration block`);
  return blocks[0]!;
}

function rgba(value: string): number[] {
  if (/^#[\da-f]{6}$/i.test(value)) {
    return [1, 3, 5].map((offset) => parseInt(value.slice(offset, offset + 2), 16)).concat(1);
  }
  const match = value.match(/^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/);
  assert.ok(match, `${value} is an explorer colour`);
  return match.slice(1).map(Number);
}

function composite(foreground: number[], background: number[]): number[] {
  return foreground.slice(0, 3).map((channel, index) =>
    channel * foreground[3]! + background[index]! * (1 - foreground[3]!)
  ).concat(1);
}

function luminance(colour: number[]): number {
  const channels = colour.slice(0, 3).map((channel) => {
    const linear = channel / 255;
    return linear <= 0.04045 ? linear / 12.92 : ((linear + 0.055) / 1.055) ** 2.4;
  });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

async function names_app_colours_are_roles_of_the_explorer_palette() {
  const palette = await readFile(new URL('palette.ts', foundations), 'utf8');
  const css = await readFile(stylesheet, 'utf8');
  const light = paletteRoles(palette, 'LIGHT');
  const dark = paletteRoles(palette, 'DARK');
  const roots = styleBlocks(css, ':root');
  assert.equal(roots.length, 2, 'default and automatic colour schemes exist');
  const defaults = declarations(roots[0]!);
  const automatic = declarations(roots[1]!);
  const explicitLight = declarations(styleBlock(css, ":root[data-theme='light']"));
  const explicitDark = declarations(styleBlock(css, ":root[data-theme='dark']"));
  const tokens = Object.keys(colourRoles).sort();
  for (const scheme of [defaults, automatic, explicitLight, explicitDark]) {
    assert.deepEqual(Object.keys(scheme).filter((token) => token.startsWith('--color-')).sort(), tokens);
  }
  for (const [token, role] of Object.entries(colourRoles)) {
    assert.ok(Object.hasOwn(light, role) && Object.hasOwn(dark, role), `${role} exists in both schemes`);
    assert.equal(defaults[token], light[role], `${token} defaults to light ${role}`);
    assert.equal(explicitLight[token], light[role], `${token} uses light ${role}`);
    assert.equal(explicitDark[token], dark[role], `${token} uses dark ${role}`);
    assert.equal(automatic[token], `light-dark(${light[role]}, ${dark[role]})`, `${token} follows the system scheme`);
  }

  const allowed = new Set([...Object.values(light), ...Object.values(dark)].map((value) => value.toLowerCase()));
  const literals = [...css.matchAll(/#[\da-f]+\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi)];
  assert.ok(literals.length > 0);
  for (const [literal] of literals) {
    assert.ok(allowed.has(literal.toLowerCase()), `${literal} belongs to the explorer palette`);
  }
  for (const [, property, value] of css.matchAll(/([\w-]+):\s*([^;{}]+);/g)) {
    if (/^(?:--color-|--shadow-|color$|background|border|outline|box-shadow|scrollbar-color)/.test(property!)) {
      const remaining = value!
        .replace(/var\(--[\w-]+\)/g, '')
        .replace(/#[\da-f]+\b|rgba?\([^()]*\)/gi, '')
        .replace(/light-dark\(|\b(?:none|solid|auto|currentColor)\b/g, '')
        .replace(/\b[\d.]+(?:px|rem|em)?\b/g, '');
      assert.doesNotMatch(remaining, /[a-z]/i, `${property} uses palette colours or paired tokens`);
    }
  }

  const textPairs = [
    ['--color-ink', '--color-page'],
    ['--color-ink', '--color-surface'],
    ['--color-ink', '--color-surface-raised'],
    ['--color-ink-muted', '--color-page'],
    ['--color-ink-muted', '--color-surface'],
    ['--color-ink-muted', '--color-surface-muted'],
    ['--color-ink-subtle', '--color-page'],
    ['--color-ink-subtle', '--color-surface'],
    ['--color-ink-subtle', '--color-surface-raised'],
    ['--color-accent-strong', '--color-page'],
    ['--color-accent-contrast', '--color-accent'],
    ['--color-accent-contrast', '--color-accent-strong'],
    ['--color-success', '--color-success-surface'],
    ['--color-danger', '--color-danger-surface'],
    ['--color-page', '--color-ink'],
  ];
  for (const [scheme, values] of Object.entries({ light: explicitLight, dark: explicitDark })) {
    for (const [foreground, background] of textPairs) {
      const backdrop = composite(rgba(values[background!]!), rgba(values['--color-surface']!));
      const ink = composite(rgba(values[foreground!]!), backdrop);
      const a = luminance(ink);
      const b = luminance(backdrop);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= 4.5, `${scheme} ${foreground} on ${background}: ${ratio} >= 4.5`);
    }
  }
}

async function names_app_radii_and_shadows_follow_the_explorer_theme() {
  const borders = await readFile(new URL('borders.ts', foundations), 'utf8');
  const shadows = await readFile(new URL('shadows.ts', foundations), 'utf8');
  const css = await readFile(stylesheet, 'utf8');
  const tokens = declarations(css);
  for (const [token, role] of Object.entries({
    '--radius-sm': 'control',
    '--radius-md': 'card',
    '--radius-lg': 'card',
    '--radius-pill': 'pill',
  })) {
    const reference = borders.match(new RegExp(`\\b${role}: \\{ value: '([^']+)' \\}`));
    assert.ok(reference, `${role} exists in explorer radii`);
    assert.equal(tokens[token], reference[1], `${token} follows ${role}`);
  }
  const card = shadows.match(/\bcard: \{ value: '([^']+)' \}/);
  const overlay = shadows.match(/\boverlay: \{ value: '([^']+)' \}/);
  assert.ok(card && overlay);
  assert.equal(tokens['--shadow-sm'], card[1]);
  assert.equal(tokens['--shadow-md'], overlay[1]!.replace('{colors.hairline}', 'var(--color-border)'));
  const shadowDeclarations = [...css.matchAll(/(--shadow-[\w-]+):\s*([^;]+);/g)];
  assert.ok(shadowDeclarations.length >= 2);
  for (const [, token, value] of shadowDeclarations) {
    assert.ok(
      value === card[1] || value === overlay[1]!.replace('{colors.hairline}', 'var(--color-border)'),
      `${token} has no blur and follows an explorer shadow`
    );
  }
  assert.match(styleBlock(css, '.card'), /box-shadow: var\(--shadow-sm\);/);
  assert.match(styleBlock(css, '.brand-mark'), /box-shadow: var\(--shadow-md\);/);
  assert.equal(tokens['--focus-ring'], '0 0 0 0.2rem');
  assert.match(styleBlock(css, ':focus-visible'), /box-shadow: var\(--focus-ring\) var\(--color-focus\);/);
}

async function names_app_layout_loads_the_two_families_of_the_explorer() {
  const typography = await readFile(new URL('typography.ts', foundations), 'utf8');
  const layout = await readFile(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
  const tokens = declarations(styleBlocks(await readFile(stylesheet, 'utf8'), ':root')[0]!);
  const body = typography.match(/BODY_TYPEFACE = [^\n]+\?\? '([^,']+)/);
  const mono = typography.match(/MONO_TYPEFACE = '"([^"]+)"/);
  assert.ok(body && mono);
  assert.match(layout, /import \{ Inter, JetBrains_Mono \} from 'next\/font\/google';/);
  for (const [loader, variable, instance, token, family, fallback] of [
    ['Inter', '--font-inter', 'inter', '--font-sans', body[1], "'Segoe UI', Roboto, Helvetica, Arial, sans-serif"],
    ['JetBrains_Mono', '--font-jetbrains-mono', 'jetbrainsMono', '--font-mono', mono[1], "'SFMono-Regular', Consolas, 'Liberation Mono', monospace"],
  ]) {
    assert.equal(loader!.replaceAll('_', ' '), family);
    const loading = layout.match(new RegExp(`const ${instance} = ${loader}\\(\\{([\\s\\S]*?)\\}\\);`));
    assert.ok(loading, `${family} is loaded by Next.js`);
    assert.match(loading[1]!, new RegExp(`variable: '${variable}'`));
    assert.match(loading[1]!, /subsets: \['latin'\]/);
    assert.match(loading[1]!, /display: 'swap'/);
    assert.equal(tokens[token!], `var(${variable}), '${family}', ${fallback}`);
  }
  assert.match(layout, /<html\b[^>]*className=\{`\$\{inter\.variable\} \$\{jetbrainsMono\.variable\}`\}/);
  assert.doesNotMatch(layout, /<link\b[^>]*https?:\/\/|@import\s+url/);
}

test(names_app_colours_are_roles_of_the_explorer_palette);
test(names_app_radii_and_shadows_follow_the_explorer_theme);
test(names_app_layout_loads_the_two_families_of_the_explorer);
