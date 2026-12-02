import { describe, expect, it } from 'vitest';
import { DEFAULT_SELECTION, THEME_IDS, themeCatalogue } from './catalogue';
import { parseSelection, resolveTheme } from './resolve';
import type { ResolvedTheme, ThemeEnvironment } from './schema';
import { DESKTOP_RAMP, NAMED_TYPE_SIZES, PHONE_RAMP, desktopTokens, nearestStep } from './tokens';

const DARK: ThemeEnvironment = { colorScheme: 'dark', reducedMotion: false };
const LIGHT: ThemeEnvironment = { colorScheme: 'light', reducedMotion: false };

function computedPx(resolved: ResolvedTheme, property: string): number {
  const value = resolved.properties[property];
  expect(value).toMatch(/rem$/);
  const root = parseFloat(resolved.properties['--root-font-size']) / 100;
  return parseFloat(value) * themeCatalogue.layout.rootPx * root;
}

describe('resolveTheme', () => {
  it('resolves the iOS theme with the fixed layout scale', () => {
    const resolved = resolveTheme(DEFAULT_SELECTION, DARK);
    expect(resolved.id).toBe('dark');
    expect(resolved.scheme).toBe('dark');
    expect(resolved.properties).toMatchObject({
      '--color-surface-page': '#0A0C12',
      '--color-surface-base': '#0A0C12',
      '--color-surface-card': '#1F232C',
      '--color-surface-raised': 'var(--color-surface-card)',
      '--color-surface-pressed': '#3E424C',
      '--color-raised-sheet': '#1F232C',
      '--color-text-primary': '#F2F4F8',
      '--color-action-fill': '#2A68E6',
      '--color-action-on-fill': '#FFFFFF',
      '--color-action-primary': 'var(--color-action-fill)',
      '--color-action-primary-muted': 'rgba(79, 125, 255, 0.14)',
      '--color-action-text': '#8FA9FF',
      '--color-border-separator': 'rgba(255, 255, 255, 0.16)',
      '--color-overlay-scrim': 'rgba(0, 0, 0, 0.50)',
      '--pax-bg': 'var(--color-surface-page)',
      '--pax-accent': 'var(--color-action-fill)',
      '--font-size-md': '1rem',
      '--font-size-xl': '1.75rem',
      '--space-4': '1rem',
      '--density-control': '2.75rem',
      '--touch-target': '2.75rem',
      '--radius-lg': '1rem',
      '--root-font-size': '100%',
      '--font-sans': themeCatalogue.typography.sans,
      '--motion-normal': '200ms',
      '--motion-push': '350ms',
      '--motion-sheet': '400ms',
      '--motion-ease-push': 'cubic-bezier(0.32, 0.72, 0, 1)',
      '--font-size-17': '1.0625rem',
      '--line-height-17': '1.375rem',
      '--font-size-44': '2.75rem',
      '--size-button': '3.25rem',
      '--z-splash': '120',
      '--motion-scale': '1',
    });
  });

  it('follows the system colour scheme only when the selection says system', () => {
    expect(resolveTheme(DEFAULT_SELECTION, DARK).id).toBe('dark');
    expect(resolveTheme(DEFAULT_SELECTION, LIGHT).id).toBe('light');
    expect(resolveTheme(DEFAULT_SELECTION, LIGHT).scheme).toBe('light');
    expect(resolveTheme(DEFAULT_SELECTION, LIGHT).properties['--color-surface-base']).toBe(
      themeCatalogue.themes.light.colors.surface.base
    );
    expect(resolveTheme({ theme: 'dark' }, LIGHT).id).toBe('dark');
    expect(resolveTheme({ theme: 'light' }, DARK).id).toBe('light');
  });

  it('keeps the regular type scale, spacing and control heights', () => {
    for (const theme of THEME_IDS) {
      const resolved = resolveTheme({ theme }, DARK);
      expect(resolved.properties['--font-scale']).toBe('1');
      expect(resolved.properties['--root-font-size']).toBe('100%');
      expect(computedPx(resolved, '--font-size-md')).toBe(16);
      expect(computedPx(resolved, '--space-4')).toBe(16);
      expect(computedPx(resolved, '--density-control')).toBe(44);
    }
  });

  it('never lets a touch target fall below the minimum', () => {
    for (const theme of THEME_IDS) {
      const resolved = resolveTheme({ theme }, DARK);
      expect(computedPx(resolved, '--touch-target')).toBeGreaterThanOrEqual(
        themeCatalogue.layout.touchTargetPx - 0.01
      );
    }
  });

  it('stops motion when the system asks for reduced motion', () => {
    const reduced = resolveTheme(DEFAULT_SELECTION, { colorScheme: 'dark', reducedMotion: true });
    expect(reduced.reducedMotion).toBe(true);
    expect(reduced.properties['--motion-fast']).toBe('0ms');
    expect(reduced.properties['--motion-normal']).toBe('0ms');
    expect(reduced.properties['--motion-slow']).toBe('0ms');
    expect(reduced.properties['--motion-scale']).toBe('0');
    for (const name of Object.keys(reduced.properties).filter((name) => /^--motion-(?!ease|scale|shimmer|scan)/.test(name))) {
      expect(reduced.properties[name], name).toBe('0ms');
    }
    expect(resolveTheme(DEFAULT_SELECTION, DARK).properties['--motion-fast']).toBe('150ms');
  });

  it('uses the system font for text and the system monospace role for addresses and amounts', () => {
    for (const theme of THEME_IDS) {
      const resolved = resolveTheme({ theme }, DARK);
      expect(resolved.properties['--font-sans']).toBe(themeCatalogue.typography.sans);
      expect(resolved.properties['--font-display']).toBe(themeCatalogue.typography.sans);
      expect(resolved.properties['--font-mono']).toBe(themeCatalogue.typography.mono);
    }
  });
});

describe('type ramp', () => {
  const px = (value: string) => parseFloat(value) * 16;
  it('resolves every named size to a step of the closed phone ramp, and to the desktop ramp on the desktop', () => {
    const phone = new Set(PHONE_RAMP.map(([size]) => size));
    const desktop = new Set(DESKTOP_RAMP.map(([size]) => size));
    const properties = resolveTheme(DEFAULT_SELECTION, DARK).properties;
    for (const size of NAMED_TYPE_SIZES) {
      expect(phone.has(px(properties[`--font-size-${size}`])), `phone ${size}`).toBe(true);
      expect(desktop.has(px(desktopTokens[`--font-size-${size}`])), `desktop ${size}`).toBe(true);
    }
    for (const name of ['xs', 'sm', 'md', 'lg', 'xl']) {
      expect(phone.has(px(properties[`--type-size-${name}`])), name).toBe(true);
      expect(phone.has(px(properties[`--font-size-${name}`])), name).toBe(true);
    }
    expect(px(properties['--font-size-14'])).toBe(15);
    expect(px(properties['--font-size-20'])).toBe(17);
    expect(px(properties['--font-size-52'])).toBe(44);
    expect(px(properties['--line-height-44'])).toBe(52);
    expect(px(desktopTokens['--font-size-14'])).toBe(14);
    expect(px(desktopTokens['--line-height-17'])).toBe(24);
    expect(nearestStep(PHONE_RAMP, 14)[0]).toBe(15);
    expect(properties['--font-weight-light']).toBe('400');
  });
});

describe('parseSelection', () => {
  it('reads a stored selection and replaces unknown fields with the defaults', () => {
    expect(parseSelection(null)).toBeNull();
    expect(parseSelection('not json')).toBeNull();
    expect(parseSelection('[]')).toBeNull();
    expect(parseSelection('"dark"')).toBeNull();
    for (const theme of ['system', ...THEME_IDS]) {
      expect(parseSelection(JSON.stringify({ theme }))).toEqual({ theme });
    }
    expect(parseSelection(JSON.stringify({ theme: 'neon' }))).toEqual(DEFAULT_SELECTION);
    expect(parseSelection(JSON.stringify({ theme: 'toString' }))).toEqual(DEFAULT_SELECTION);
  });
});
