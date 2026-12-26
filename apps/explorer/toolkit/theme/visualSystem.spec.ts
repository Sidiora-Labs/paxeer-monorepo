import type { SystemStyleObject } from '@chakra-ui/react';
import { ChakraProvider } from '@chakra-ui/react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { expect, test } from 'vitest';

import { TableBody, TableCell, TableRoot, TableRow } from '../chakra/table';
import { TabsCounter } from '../chakra/tabs';
import { radii } from './foundations/borders';
import colors from './foundations/colors';
import semanticTokens from './foundations/semanticTokens';
import shadows from './foundations/shadows';
import { BODY_TYPEFACE, FALLBACK_TYPEFACES, fonts, textStyles } from './foundations/typography';
import globalCss from './globalCss';
import system from './theme';

type Mode = '_light' | '_dark';

function atPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => {
    if (typeof node !== 'object' || node === null) {
      return undefined;
    }
    return (node as Record<string, unknown>)[key];
  }, source);
}

function colourTokens(node: unknown, path = ''): Array<[ string, Record<string, unknown> ]> {
  if (typeof node !== 'object' || node === null) {
    throw new Error(`Invalid semantic colour at ${ path }`);
  }
  const record = node as Record<string, unknown>;
  if ('value' in record) {
    expect(record.value).toBeTypeOf('object');
    expect(record.value).toHaveProperty('_light');
    expect(record.value).toHaveProperty('_dark');
    return [ [ path, record.value as Record<string, unknown> ] ];
  }
  return Object.entries(record).flatMap(([ key, child ]) => colourTokens(child, path ? `${ path }.${ key }` : key));
}

function resolveColour(path: string, mode: Mode, visited = new Set<string>()): string {
  if (visited.has(path)) {
    throw new Error(`Circular colour reference: ${ path }`);
  }
  const next = new Set(visited).add(path);
  const [ name, opacity ] = path.split('/');
  let node = atPath(semanticTokens, name) ?? atPath({ colors }, name);
  if (typeof node === 'object' && node !== null && !('value' in node)) {
    node = (node as Record<string, unknown>).DEFAULT;
  }
  const value = atPath(node, 'value');
  const raw = typeof value === 'string' ? value : atPath(value, mode);
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error(`Unresolved colour ${ path } in ${ mode }`);
  }
  const reference = /^\{(.+)\}$/.exec(raw);
  const result = reference ? resolveColour(reference[1], mode, next) : raw;
  if (opacity !== undefined) {
    expect(result).toMatch(/^#[0-9a-f]{6}$/i);
    const rgb = [ 1, 3, 5 ].map((start) => parseInt(result.slice(start, start + 2), 16));
    return `rgba(${ rgb.join(',') },${ Number(opacity) / 100 })`;
  }
  return result;
}

test('all semantic colours resolve in both modes', () => {
  const tokens = colourTokens(semanticTokens?.colors);
  expect(tokens.length).toBeGreaterThan(200);
  for (const [ path ] of tokens) {
    for (const mode of [ '_light', '_dark' ] as const) {
      expect(resolveColour(`colors.${ path }`, mode))
        .toMatch(/^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|transparent)$/i);
    }
  }
});

test('semantic roles match visual system', () => {
  const expected: Record<string, [ string, string ]> = {
    canvas: [ '#F7F8FA', '#0B0C10' ],
    surface: [ '#FFFFFF', '#111319' ],
    raised: [ '#EDF0F5', '#1D222D' ],
    hairline: [ '#DFE4EC', '#303645' ],
    'border.strong': [ 'rgba(16,18,24,0.55)', 'rgba(255,255,255,0.40)' ],
    'text.primary': [ '#0E1016', '#F2F4F8' ],
    'text.secondary': [ '#4B5262', '#A0A8B8' ],
    'text.muted': [ '#59657A', '#A1ABBE' ],
    accent: [ '#2B4FDA', '#87A8FF' ],
    'accent.soft': [ '#EAF0FF', '#1D2945' ],
    onAccent: [ '#FFFFFF', '#0B0C10' ],
    positive: [ '#06663D', '#2FD27D' ],
    positiveSoft: [ '#E1F6EC', '#113529' ],
    negative: [ '#B32333', '#FF838B' ],
    negativeSoft: [ '#FDE9EB', '#3B1F29' ],
    warning: [ '#824B00', '#F5B544' ],
    warningSoft: [ '#FFF2D9', '#392C18' ],
    headerBar: [ '#FFFFFF', '#111319' ],
    focusRing: [ '#2B4FDA', '#87A8FF' ],
    'sparkline.up': [ '#06663D', '#2FD27D' ],
    'sparkline.down': [ '#B32333', '#FF838B' ],
    'chart.grid': [ '#DFE4EC', '#303645' ],
    'chart.area.start': [ 'rgba(43,79,218,0.30)', 'rgba(79,125,255,0.30)' ],
    'chart.area.stop': [ 'rgba(43,79,218,0)', 'rgba(79,125,255,0)' ],
  };
  for (const [ name, [ light, dark ] ] of Object.entries(expected)) {
    expect(resolveColour(`colors.${ name }`, '_light')).toBe(light);
    expect(resolveColour(`colors.${ name }`, '_dark')).toBe(dark);
  }
  expect(atPath(semanticTokens, 'blurs.headerBar.value')).toBe('12px');
});

test('legacy keys inherit the roles', () => {
  const aliases = {
    graphStart: 'chart.area.start', graphStop: 'chart.area.stop',
    incoming: 'positive', incomingSoft: 'positiveSoft', outgoing: 'warning', outgoingSoft: 'warningSoft',
    success: 'positive', successSoft: 'positiveSoft', destructive: 'negative', destructiveSoft: 'negativeSoft',
    tonal: 'accent.soft', outline: 'hairline', dataTableBorder: 'hairline', selectedOption: 'accent.soft',
    'bg.primary': 'canvas', 'bg.surface': 'surface', 'bg.overlay': 'raised', 'bg.sunken': 'raised',
    'border.divider': 'hairline', heading: 'text.primary', 'icon.primary': 'text.secondary', 'icon.secondary': 'text.muted',
    'accent.strong': 'accent', 'feedback.success.fg': 'positive', 'feedback.success.bg': 'positiveSoft',
    'feedback.error.fg': 'negative', 'feedback.error.bg': 'negativeSoft',
    'feedback.warning.fg': 'warning', 'feedback.warning.bg': 'warningSoft',
    'button.solid.bg': 'accent', 'button.solid.text': 'onAccent',
    'table.row.hover': 'raised', 'card.border': 'hairline', 'header.sticky.bg': 'headerBar',
    'stat.indicator.up': 'positive', 'stat.indicator.down': 'negative',
    'badge.green.fg': 'positive', 'badge.green.bg': 'positiveSoft', 'badge.red.fg': 'negative', 'badge.red.bg': 'negativeSoft',
    'badge.blue.fg': 'accent', 'badge.blue.bg': 'accent.soft', 'badge.yellow.fg': 'warning', 'badge.yellow.bg': 'warningSoft',
  };
  for (const [ name, role ] of Object.entries(aliases)) {
    for (const mode of [ '_light', '_dark' ] as const) {
      expect(resolveColour(`colors.${ name }`, mode)).toBe(resolveColour(`colors.${ role }`, mode));
    }
  }
  for (const [ name, role ] of Object.entries({
    graphStart: 'chart.area.start', graphStop: 'chart.area.stop', success: 'positive', successSoft: 'positiveSoft',
    destructive: 'negative', destructiveSoft: 'negativeSoft', warning: 'warning', warningSoft: 'warningSoft',
    tonal: 'accent.soft', outline: 'hairline', dataTableBorder: 'hairline', selectedOption: 'accent.soft',
  })) {
    for (const mode of [ '_light', '_dark' ] as const) {
      expect(resolveColour(`colors.theme.${ name }.${ mode }`, mode)).toBe(resolveColour(`colors.${ role }`, mode));
    }
  }
});

test('type scale and families match the brief', () => {
  expect(system.token('fontWeights.semibold')).toBe('600');
  expect(system.token('fontWeights.medium')).toBe('500');
  expect(system.token('fontWeights.normal')).toBe('400');
  const scale = {
    display: [ '2.5rem', '2.75rem', 'semibold' ], h1: [ '1.75rem', '2rem', 'semibold' ], h2: [ '1.25rem', '1.5rem', 'semibold' ],
    body: [ '0.875rem', '1.25rem', 'normal' ], small: [ '0.8125rem', '1.125rem', 'normal' ], label: [ '0.6875rem', '1rem', 'semibold' ],
    number: [ '0.8125rem', '1.125rem', 'medium' ], statValue: [ '1.5rem', '1.75rem', 'semibold' ],
  };
  for (const [ name, [ fontSize, lineHeight, fontWeight ] ] of Object.entries(scale)) {
    expect(atPath(textStyles, `${ name }.value`)).toMatchObject({ fontSize, lineHeight, fontWeight });
  }
  for (const name of [ 'display', 'h1', 'h2', 'body', 'small', 'label' ]) {
    expect(atPath(textStyles, `${ name }.value.fontFamily`)).toBe('body');
  }
  expect(atPath(textStyles, 'display.value.letterSpacing')).toBe('-0.02em');
  expect(atPath(textStyles, 'h1.value.letterSpacing')).toBe('-0.01em');
  expect(atPath(textStyles, 'label.value')).toMatchObject({ textTransform: 'uppercase', letterSpacing: '0.08em', color: 'text.muted' });
  for (const name of [ 'number', 'statValue' ]) {
    expect(atPath(textStyles, `${ name }.value`)).toMatchObject({ fontFamily: 'mono', fontVariantNumeric: 'tabular-nums' });
  }
  expect(atPath(fonts, 'body.value')).toBe(`${ BODY_TYPEFACE }, ${ FALLBACK_TYPEFACES }`);
  expect(atPath(fonts, 'heading.value')).toBe(atPath(fonts, 'body.value'));
  expect(atPath(fonts, 'mono.value')).toBe('"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace');
});

function expectedRecipeStyles(styles: SystemStyleObject) {
  return system.layers.wrap('recipes', system.css(styles));
}

function contrast(foreground: string, background: string) {
  const rgb = (hex: string) => [ 1, 3, 5 ].map(start => parseInt(hex.slice(start, start + 2), 16));
  const backdrop = rgb(background);
  const [ red, green, blue, alpha = 1 ] = foreground.startsWith('rgba') ?
    foreground.slice(5, -1).split(',').map(Number) : rgb(foreground);
  const rendered = [ red, green, blue ].map((channel, i) => Math.round(channel * alpha + backdrop[i] * (1 - alpha)));

  const luminance = (channels: Array<number>) => {
    const [ r, g, b ] = channels.map(channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(rendered);
  const b = luminance(backdrop);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('checkboxes, radios and switches have contrasting controls and marks in both modes', () => {
  const selected = { bg: 'accentFill', borderColor: 'accentFill', color: 'control.mark' };
  expect(system.sva(system.getSlotRecipe('checkbox'))({ variant: 'solid' }).control).toMatchObject(expectedRecipeStyles({
    borderColor: 'checkbox.control.border',
    '&:is([data-state=checked], [data-state=indeterminate])': selected,
  }));
  expect(system.sva(system.getSlotRecipe('radioGroup'))({ variant: 'solid' }).itemControl).toMatchObject(expectedRecipeStyles({
    borderColor: 'radio.control.border', _checked: selected,
  }));
  const toggle = system.sva(system.getSlotRecipe('switch'))({ variant: 'primary' });
  expect(toggle.control).toMatchObject(expectedRecipeStyles({ bg: 'switch.primary.bg', _checked: { bg: 'accentFill' } }));
  expect(toggle.thumb).toMatchObject(expectedRecipeStyles({ bg: 'control.mark' }));

  for (const mode of [ '_light', '_dark' ] as const) {
    const colour = (name: string) => resolveColour(`colors.${ name }`, mode);
    expect(contrast(colour('control.mark'), colour('accentFill'))).toBeGreaterThanOrEqual(3);
    for (const token of [
      'accentFill', 'checkbox.control.border', 'checkbox.control.border.hover',
      'radio.control.border', 'radio.control.border.hover', 'switch.primary.bg',
    ]) {
      expect(contrast(colour(token), colour('surface'))).toBeGreaterThanOrEqual(3);
    }
  }
});

test('recipes resolve to the visual system', () => {
  for (const variant of [ 'line', 'scan' ] as const) {
    const table = system.sva(system.getSlotRecipe('table'))({ variant, size: 'md' });
    expect(table.columnHeader).toMatchObject(expectedRecipeStyles({
      fontSize: '12.5px', fontWeight: 'semibold', height: '46px', py: 0, borderColor: 'hairline',
    }));
    expect(table.row).toMatchObject(expectedRecipeStyles({ height: '48px', bg: 'surface', _hover: { bg: 'raised' } }));
    expect(table.cell).toMatchObject(expectedRecipeStyles({ fontSize: '14.5px', height: '48px', borderColor: 'hairline' }));
    expect(table.cell).toMatchObject(expectedRecipeStyles({
      '&[data-is-numeric=true], &[data-numeric]': { textAlign: 'right', textStyle: 'number', fontSize: '14.5px' },
    }));
  }
  for (const variant of [ 'solid', 'secondary', 'pill', 'segmented' ] as const) {
    const tabs = system.sva(system.getSlotRecipe('tabs'))({ variant, size: 'md' });
    expect(tabs.trigger).toMatchObject(expectedRecipeStyles({
      borderRadius: 'control', bg: 'raised', fontSize: '12.5px',
      _selected: { color: 'white', bg: 'accentFill' },
    }));
    expect(tabs.list).toMatchObject(expectedRecipeStyles({ flexWrap: 'nowrap', overflowX: 'auto' }));
    expect(tabs.content).toMatchObject(expectedRecipeStyles({ _horizontal: { pt: 'var(--tabs-content-padding)' } }));
  }
  for (const size of [ '2xs', 'xs', 'sm', 'md' ] as const) {
    expect(system.cva(system.getRecipe('button'))({ variant: 'solid', size })).toMatchObject(expectedRecipeStyles({ borderRadius: 'control' }));
  }
  expect(system.cva(system.getRecipe('button'))({ variant: 'solid' })).toMatchObject(expectedRecipeStyles({
    bg: 'button.solid.bg', color: 'button.solid.text',
  }));
  for (const variant of [ 'outline', 'dropdown', 'header', 'pagination' ] as const) {
    expect(system.cva(system.getRecipe('button'))({ variant }))
      .toMatchObject(expectedRecipeStyles({ borderWidth: 'var(--chakra-border-widths-1)', borderColor: 'border.strong' }));
  }
  expect(system.cva(system.getRecipe('button'))({ variant: 'solid' })).toMatchObject(expectedRecipeStyles({
    _focusVisible: { outline: 'var(--chakra-border-widths-2) solid', outlineColor: 'focusRing', outlineOffset: 'var(--chakra-spacing-0\\.5)' },
  }));
  for (const variant of [ 'solid', 'subtle', 'direction' ] as const) {
    expect(system.cva(system.getRecipe('badge'))({ variant })).toMatchObject(expectedRecipeStyles({ borderRadius: 'pill' }));
  }
  for (const colorPalette of [ 'gray', 'green', 'red', 'orange', 'yellow', 'blue' ] as const) {
    expect(system.cva(system.getRecipe('badge'))({ colorPalette })).toMatchObject(expectedRecipeStyles({
      bg: `badge.${ colorPalette }.bg`, color: `badge.${ colorPalette }.fg`,
    }));
    expect(system.sva(system.getSlotRecipe('tag'))({ colorPalette, variant: 'subtle' }).root).toMatchObject(expectedRecipeStyles({
      borderRadius: 'pill', bgColor: `badge.${ colorPalette }.bg`, color: `badge.${ colorPalette }.fg`,
    }));
  }
  for (const size of [ 'sm', 'md', 'lg' ] as const) {
    const stat = system.sva(system.getSlotRecipe('stat'))({ variant: 'scan', size });
    expect(stat.label).toMatchObject(expectedRecipeStyles({ textStyle: 'label', fontWeight: 'semibold' }));
    expect(stat.valueText).toMatchObject(expectedRecipeStyles({ textStyle: 'statValue', fontWeight: 'semibold' }));
    expect(stat.valueText).toMatchObject(expectedRecipeStyles({
      '& [data-delta=up]': { textStyle: 'number', color: 'stat.indicator.up', fontWeight: 'medium' },
      '& [data-delta=down]': { textStyle: 'number', color: 'stat.indicator.down', fontWeight: 'medium' },
    }));
    expect(stat.root).toMatchObject(expectedRecipeStyles({ borderRadius: 'card', p: 'var(--chakra-spacing-4)', borderColor: 'hairline', boxShadow: 'card' }));
  }
  expect(atPath(radii, 'control.value')).toBe('8px');
  expect(atPath(radii, 'card.value')).toBe('12px');
  expect(atPath(radii, 'pill.value')).toBe('6px');
  expect(system.sva(system.getSlotRecipe('card'))({}).root)
    .toMatchObject(expectedRecipeStyles({ borderRadius: 'card', borderColor: 'hairline', boxShadow: 'card', bg: 'surface' }));
  expect(system.sva(system.getSlotRecipe('menu'))({ variant: 'navigation' }).content)
    .toMatchObject(expectedRecipeStyles({ borderTopColor: 'accent', borderTopWidth: '3px' }));
  expect(atPath(radii, 'full.value')).toBe('999px');
  expect(atPath(shadows, 'card.value')).toBe('0 2px 6px rgba(12,24,48,0.04)');
  expect(atPath(shadows, 'overlay.value')).toBe('0 6px 20px rgba(12,24,48,0.16)');
});

test('numeric cells and muted counts reach the components', () => {
  const content = createElement('div', null,
    createElement(TableRoot, null, createElement(TableBody, null, createElement(TableRow, null,
      createElement(TableCell, { isNumeric: true }, '125.00'), createElement(TableCell, null, 'PAX'),
    ))),
    createElement(TabsCounter, { count: 0 }), createElement(TabsCounter, { count: 12 }),
  );
  const fullMarkup = renderToStaticMarkup(createElement(ChakraProvider, { value: system, children: content }));
  expect(fullMarkup).toContain('data-emotion="css-global');
  expect(fullMarkup).toContain('--chakra-colors-black-alpha-400:');
  expect(fullMarkup).toContain('--chakra-colors-white-alpha-400:');
  // Check emitted component rules separately from the provider's complete palette declarations.
  const markup = fullMarkup.replace(/<style\s[^>]*data-emotion="css-global[^"]*"[^>]*>[\s\S]*?<\/style>/g, '');
  expect(markup).toContain('data-is-numeric="true"');
  expect(markup).toContain('125.00');
  expect(markup).toContain('var(--chakra-fonts-mono)');
  expect(markup).toContain('var(--chakra-colors-text-muted)');
  expect(markup).not.toContain('black-alpha-400');
  expect(markup).not.toContain('white-alpha-400');
});

test('relative type and motion reach the renderer', () => {
  const markup = renderToStaticMarkup(createElement(ChakraProvider, {
    value: system,
    children: createElement('main', null),
  }));
  expect(markup).toContain('--chakra-font-sizes-body:0.875rem');
  expect(markup).toContain('--chakra-spacing-4:1rem');
  expect(markup).toContain('--chakra-colors-focus-ring');
  expect(system.cva(system.getRecipe('spinner'))({ size: 'md' })).toMatchObject(expectedRecipeStyles({
    _motionSafe: { animation: 'spin' },
  }));
  expect(system.sva(system.getSlotRecipe('menu'))({}).content).toMatchObject(expectedRecipeStyles({
    _open: { _motionSafe: { animationStyle: 'slide-fade-in' } },
  }));
});

test('touch minimums use only small viewports', () => {
  const selector = Object.keys(globalCss!).find((key) => key.startsWith(':where(a[href], button,'))!;
  expect(globalCss![selector]).toEqual({
    '@media (max-width: 834px)': {
      minBlockSize: 'var(--chakra-sizes-touch-target) !important',
      minInlineSize: 'var(--chakra-sizes-touch-target) !important',
    },
  });
  expect(selector).toContain('summary');
  expect(selector).toContain('.chakra-button');
  expect(selector).toContain('[role=button]');
  expect(selector).toContain('[tabindex="0"]');
  expect(selector).toContain('[data-touch-placeholder]');
  expect(system.cva(system.getRecipe('button'))({ size: 'sm' })).toMatchObject(expectedRecipeStyles({ height: 8, minWidth: 8 }));
  expect(system.cva(system.getRecipe('input'))({ size: 'md' })).toMatchObject(expectedRecipeStyles({ height: 'var(--input-height)' }));
  expect(system.sva(system.getSlotRecipe('select'))({ size: 'sm' }).trigger)
    .toMatchObject(expectedRecipeStyles({ minHeight: 'var(--select-trigger-height)' }));
  expect(globalCss!['[data-touch-inline]']).toEqual({
    '--touch-line-size': '1lh',
    '@media (max-width: 834px)': {
      marginBlock: 'calc((var(--touch-line-size) - var(--chakra-sizes-touch-target)) / 2)',
    },
  });
  expect(globalCss!['[data-entity-link]']).toEqual({
    '@media (max-width: 834px)': {
      marginBlock: 'calc((1lh - var(--chakra-sizes-touch-target)) / 2)',
    },
  });
});
