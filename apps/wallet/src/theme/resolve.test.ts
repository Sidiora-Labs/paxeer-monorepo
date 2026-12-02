import { describe, expect, it } from 'vitest';
import { DEFAULT_SELECTION, THEME_IDS, themeCatalogue } from './catalogue';
import { parseSelection, resolveTheme } from './resolve';
import type { ResolvedTheme, ThemeEnvironment } from './schema';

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
      '--color-surface-base': 'var(--color-ios-dark-surface)',
      '--color-surface-raised': 'var(--color-ios-dark-surface-1)',
      '--color-text-primary': '#ffffff',
      '--color-action-primary': 'var(--color-ios-primary)',
      '--color-action-primary-muted': 'var(--color-ios-primary-tint)',
      '--pax-bg': 'var(--color-surface-base)',
      '--pax-accent': 'var(--color-action-primary)',
      '--font-size-md': '1rem',
      '--font-size-xl': '1.75rem',
      '--space-4': '1rem',
      '--density-control': '2.75rem',
      '--touch-target': '2.75rem',
      '--radius-lg': '1rem',
      '--root-font-size': '100%',
      '--font-sans': themeCatalogue.typography.sans,
      '--motion-normal': '200ms',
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
    expect(resolveTheme(DEFAULT_SELECTION, DARK).properties['--motion-fast']).toBe('120ms');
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
