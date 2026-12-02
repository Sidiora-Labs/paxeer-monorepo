import { describe, expect, it, test } from 'vitest';
import { DEFAULT_SELECTION, THEME_IDS, themeCatalogue } from './catalogue';
import {
  CONTROL_CONTRAST,
  TEXT_CONTRAST,
  bestInk,
  compositeOver,
  contrastRatio,
  parseColor,
  relativeLuminance,
} from './contrast';
import { libraryColour } from './library-colours.test-support';
import { themeStyleSheet } from './styles';
import { resolveTheme } from './resolve';
import {
  COLOR_PROPERTIES,
  DEFAULT_ENVIRONMENT,
  LEGACY_COLOR_ALIASES,
  LEGACY_SURFACE_TOKENS,
  LINE_TOKENS,
  OVERLAY_TOKENS,
  RAISED_TOKENS,
  SHADOW_TOKENS,
  STATE_TOKENS,
  STATUS_CONTAINER_TOKENS,
  STATUS_TOKENS,
  SURFACE_TOKENS,
  TEXT_TOKENS,
} from './schema';

/** CIELAB L* of an opaque sRGB colour (D65). */
function lightness(value: string): number {
  const y = relativeLuminance(value);
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}

function dark_text_is_readable_on_every_surface_and_raised_row_state() {
  const { surface, raised, text, state } = themeCatalogue.themes.dark.colors;
  const fills = [...Object.values(surface), ...Object.values(raised)];
  for (const fill of [surface.page, surface.card, surface.control, raised.card, raised.control]) {
    for (const layer of Object.values(state)) fills.push(compositeOver(layer, fill));
  }
  for (const [role, ink] of Object.entries(text).filter(([role]) => role !== 'disabled')) {
    for (const fill of fills) {
      expect(contrastRatio(ink, fill), `${role} on ${fill}`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
  }
}

function idle_indicator_tokens_reach_control_contrast_in_both_themes() {
  for (const theme of THEME_IDS) {
    const resolved = resolveTheme({ theme }, DEFAULT_ENVIRONMENT);
    const { surface, raised } = themeCatalogue.themes[theme].colors;
    for (const role of ['track', 'step-idle']) {
      const alias = resolved.properties[`--color-control-${role}`];
      const target = /^var\((--[\w-]+)\)$/.exec(alias);
      expect(target).not.toBeNull();
      const ink = resolved.properties[target![1]];
      for (const fill of [...Object.values(surface), ...Object.values(raised)]) {
        expect(contrastRatio(ink, fill), `${theme} ${role} on ${fill}`).toBeGreaterThanOrEqual(
          CONTROL_CONTRAST
        );
      }
    }
  }
}

test(
  dark_text_is_readable_on_every_surface_and_raised_row_state,
  dark_text_is_readable_on_every_surface_and_raised_row_state
);
test(
  idle_indicator_tokens_reach_control_contrast_in_both_themes,
  idle_indicator_tokens_reach_control_contrast_in_both_themes
);

describe('contrast', () => {
  it('implements the WCAG relative luminance contrast ratio', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 10);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#fff', '#ffffff')).toBe(1);
    expect(compositeOver('rgba(255, 255, 255, 0.5)', '#000000')).toBe('#808080');
    expect(compositeOver('#123456', '#ffffff')).toBe('#123456');
    expect(() => compositeOver('#000000', 'rgba(0, 0, 0, 0.5)')).toThrow();
  });

  it('parses hex and functional colours and refuses anything else', () => {
    expect(parseColor('#2262d1')).toEqual({ r: 34, g: 98, b: 209, a: 1 });
    expect(parseColor('rgba(255, 255, 255, 0.12)')).toEqual({ r: 255, g: 255, b: 255, a: 0.12 });
    expect(parseColor('rgb(0 0 0 / 0.45)')).toEqual({ r: 0, g: 0, b: 0, a: 0.45 });
    expect(() => parseColor('blue')).toThrow();
    expect(() => parseColor('rgb(300, 0, 0)')).toThrow();
    expect(() => relativeLuminance('rgba(0, 0, 0, 0.5)')).toThrow();
  });

  it('picks the ink with the highest contrast', () => {
    expect(bestInk('#000000', ['#111111', '#ffffff'])).toBe('#ffffff');
    expect(bestInk('#ffffff', ['#111111', '#eeeeee'])).toBe('#111111');
    expect(() => bestInk('#ffffff', [])).toThrow();
  });
});

describe('theme catalogue', () => {
  it('ships the two named colour themes', () => {
    expect(THEME_IDS).toEqual(['light', 'dark']);
    expect(themeCatalogue.themes.dark.scheme).toBe('dark');
    expect(themeCatalogue.themes.light.scheme).toBe('light');
  });

  it('defines every colour and shadow token in every theme with a valid colour', () => {
    for (const id of THEME_IDS) {
      const theme = themeCatalogue.themes[id];
      expect(Object.keys(theme.colors.surface).sort()).toEqual(
        [...SURFACE_TOKENS, ...LEGACY_SURFACE_TOKENS].sort()
      );
      expect(Object.keys(theme.colors.raised).sort()).toEqual([...RAISED_TOKENS].sort());
      expect(Object.keys(theme.colors.text).sort()).toEqual([...TEXT_TOKENS].sort());
      expect(Object.keys(theme.colors.status).sort()).toEqual(
        [...STATUS_TOKENS, ...STATUS_CONTAINER_TOKENS].sort()
      );
      expect(Object.keys(theme.colors.border).sort()).toEqual([...LINE_TOKENS].sort());
      expect(Object.keys(theme.colors.state).sort()).toEqual([...STATE_TOKENS].sort());
      expect(Object.keys(theme.colors.overlay).sort()).toEqual([...OVERLAY_TOKENS].sort());
      expect(Object.keys(theme.shadow).sort()).toEqual([...SHADOW_TOKENS].sort());
      expect(theme.colors.surface.base).toBe(theme.colors.surface.page);
      expect(theme.canvas).toBe(theme.colors.surface.page);
      for (const group of Object.values(theme.colors)) {
        for (const value of Object.values(group as Record<string, string>)) {
          expect(() => parseColor(libraryColour(value))).not.toThrow();
        }
      }
    }
  });

  it('resolves every colour property for every theme', () => {
    for (const theme of THEME_IDS) {
      const resolved = resolveTheme({ ...DEFAULT_SELECTION, theme }, DEFAULT_ENVIRONMENT);
      for (const property of COLOR_PROPERTIES) {
        expect(resolved.properties[property], `${theme} ${property}`).toBeDefined();
        expect(() => parseColor(libraryColour(resolved.properties[property]))).not.toThrow();
      }
      for (const [alias, role] of LEGACY_COLOR_ALIASES) {
        expect(resolved.properties[alias], alias).toBe(`var(${role})`);
        expect(resolved.properties[role], role).toBeDefined();
      }
    }
  });

  it('steps the dark surfaces by the fixed lightness distances and keeps the page darkest', () => {
    const { surface, raised } = themeCatalogue.themes.dark.colors;
    const step = (value: string) => lightness(value) - lightness(surface.page);
    expect(step(surface.card)).toBeCloseTo(10.3, 0);
    expect(step(surface.control)).toBeCloseTo(18.1, 0);
    expect(step(surface.pressed)).toBeCloseTo(24.5, 0);
    expect(step(surface['container-highest'])).toBeCloseTo(30.7, 0);
    expect(step(raised.sheet)).toBeCloseTo(10.3, 0);
    expect(step(raised.card)).toBeCloseTo(18.1, 0);
    expect(step(raised.control)).toBeCloseTo(24.5, 0);
    expect(step(raised.pressed)).toBeCloseTo(35.8, 0);
    for (const token of SURFACE_TOKENS)
      expect(step(surface[token]), token).toBeGreaterThanOrEqual(0);
    // Light: the card is white and the page one step below it, visible against each other.
    const lightSurface = themeCatalogue.themes.light.colors.surface;
    expect(lightSurface.card).toBe('#FFFFFF');
    expect(contrastRatio(lightSurface.card, lightSurface.page)).toBeGreaterThanOrEqual(1.1);
    expect(contrastRatio(surface.card, surface.page)).toBeGreaterThanOrEqual(1.2);
  });

  it('keeps primary text at text contrast on every surface of every theme', () => {
    for (const id of THEME_IDS) {
      const { surface, raised, text } = themeCatalogue.themes[id].colors;
      for (const fill of [...Object.values(surface), ...Object.values(raised)]) {
        for (const ink of [text.primary, text.strong]) {
          expect(contrastRatio(ink, fill), `${id} ${ink} on ${fill}`).toBeGreaterThanOrEqual(
            TEXT_CONTRAST
          );
        }
      }
    }
  });

  it('keeps secondary, tertiary, accent and status text at text contrast where they are used', () => {
    for (const id of THEME_IDS) {
      const { surface, raised, text, action, status } = themeCatalogue.themes[id].colors;
      // Page, card, control and the raised card (T-9, T-12, T-15); the sheet and the popover besides.
      const fills: Array<[string, string]> = [
        ['page', surface.page],
        ['container', surface.container],
        ['card', surface.card],
        ['control', surface.control],
        ['popover', surface.popover],
        ['raised.sheet', raised.sheet],
        ['raised.card', raised.card],
      ];
      const inks: Array<[string, string]> = [
        ['text.secondary', text.secondary],
        ['text.tertiary', text.tertiary],
        ['action.text', action.text],
        ...STATUS_TOKENS.map((token) => [`status.${token}`, status[token]] as [string, string]),
      ];
      for (const [fillName, fill] of fills) {
        for (const [name, ink] of inks) {
          expect(contrastRatio(ink, fill), `${id} ${name} on ${fillName}`).toBeGreaterThanOrEqual(
            TEXT_CONTRAST
          );
        }
      }
      // Secondary text on a pressed row and on the raised control (the disabled main button form).
      expect(
        contrastRatio(text.secondary, surface.pressed),
        `${id} secondary on pressed`
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(
        contrastRatio(text.secondary, raised.control),
        `${id} secondary on raised control`
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(
        contrastRatio(text.secondary, surface.control),
        `${id} disabled main button`
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
  });

  it('keeps the label on the main button fill at text contrast, pressed included', () => {
    for (const id of THEME_IDS) {
      const { action, state, surface } = themeCatalogue.themes[id].colors;
      expect(contrastRatio(action['on-fill'], action.fill), id).toBeGreaterThanOrEqual(
        TEXT_CONTRAST
      );
      expect(contrastRatio(action['on-fill'], action['fill-pressed']), id).toBeGreaterThanOrEqual(
        TEXT_CONTRAST
      );
      expect(action['fill-pressed']).toBe(
        compositeOver('rgba(0, 0, 0, 0.12)', action.fill).toUpperCase()
      );
      expect(parseColor(state.pressed).a).toBeGreaterThan(0);
      expect(
        contrastRatio(action.text, compositeOver(action['primary-muted'], surface.control))
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
  });

  it('keeps each status colour at text contrast on its own solid container', () => {
    for (const id of THEME_IDS) {
      const { status } = themeCatalogue.themes[id].colors;
      for (const token of STATUS_TOKENS) {
        expect(
          parseColor(status[`${token}-container`]).a,
          `${id} ${token} container is solid`
        ).toBe(1);
        expect(
          contrastRatio(status[token], status[`${token}-container`]),
          `${id} ${token} on its container`
        ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      }
    }
  });

  it('draws the field boundary at control contrast and the hairline at the separator contrast', () => {
    for (const id of THEME_IDS) {
      const { surface, raised, border } = themeCatalogue.themes[id].colors;
      for (const fill of [surface.page, surface.card, raised.card]) {
        expect(
          contrastRatio(compositeOver(border.input, fill), fill),
          `${id} input on ${fill}`
        ).toBeGreaterThanOrEqual(CONTROL_CONTRAST);
      }
      const hairline = contrastRatio(compositeOver(border.separator, surface.card), surface.card);
      expect(hairline, `${id} hairline`).toBeGreaterThanOrEqual(1.6);
      expect(hairline, `${id} hairline`).toBeLessThanOrEqual(1.8);
      // The focus ring (accent text) against the page and the card.
      const ring = themeCatalogue.themes[id].colors.action.text;
      expect(contrastRatio(ring, surface.page)).toBeGreaterThanOrEqual(CONTROL_CONTRAST);
      expect(contrastRatio(ring, surface.card)).toBeGreaterThanOrEqual(CONTROL_CONTRAST);
    }
  });

  it('generates the root stylesheet from the default selection', () => {
    const css = themeStyleSheet();
    const block = /:root\s*\{([^}]*)\}/.exec(css);
    expect(block).not.toBeNull();
    const declared = new Map<string, string>();
    for (const line of block![1].split(';')) {
      const match = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(line);
      if (match) declared.set(match[1], match[2]);
    }
    const resolved = resolveTheme(DEFAULT_SELECTION, DEFAULT_ENVIRONMENT);
    expect(resolved.id).toBe('dark');
    for (const [name, value] of Object.entries(resolved.properties)) {
      expect(declared.get(name), name).toBe(value);
    }
  });
});
