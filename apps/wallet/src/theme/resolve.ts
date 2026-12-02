import { themeCatalogue } from './catalogue';
import type {
  ResolvedTheme,
  ThemeColors,
  ThemeData,
  ThemeEnvironment,
  ThemeId,
  ThemeSelection,
} from './schema';

export function resolveThemeWith(
  data: ThemeData,
  selection: ThemeSelection,
  env: ThemeEnvironment
): ResolvedTheme {
  const themeId: ThemeId =
    selection.theme === 'system'
      ? env.colorScheme === 'light'
        ? 'light'
        : 'dark'
      : selection.theme;
  const theme = data.themes[themeId];
  const fmt = function (value: number): string {
    return String(Math.round(value * 10000) / 10000);
  };
  const rem = function (value: number): string {
    return fmt(value) + 'rem';
  };
  const properties: Record<string, string> = { ...data.properties };

  (Object.keys(theme.colors) as Array<keyof ThemeColors>).forEach(function (group) {
    const tokens = theme.colors[group] as Record<string, string>;
    Object.keys(tokens).forEach(function (token) {
      properties['--color-' + group + '-' + token] = tokens[token];
    });
  });
  for (const status of ['success', 'danger', 'warning', 'info'] as const) {
    properties['--color-status-' + status + '-muted'] = theme.colors.overlay['shimmer-strong'];
    properties['--color-status-' + status + '-surface'] = theme.colors.surface.control;
    properties['--color-control-' + status] = theme.colors.status[status];
  }
  properties['--color-action-primary-muted-surface'] = theme.colors.surface.control;
  properties['--color-action-text'] = theme.colors.action.primary;
  properties['--color-action-control-fill'] = theme.colors.action.primary;
  properties['--color-action-control-ink'] = theme.colors.action['on-primary'];
  properties['--color-control-fill'] = theme.colors.surface.control;
  properties['--color-control-ink'] = theme.colors.text.primary;
  properties['--color-control-accent'] = theme.colors.action.primary;
  data.aliases.forEach(function (alias) {
    properties[alias[0]] = 'var(' + alias[1] + ')';
  });

  const typeSizes = data.typography.sizes as Record<string, number>;
  Object.keys(typeSizes).forEach(function (step) {
    properties['--font-size-' + step] = rem(typeSizes[step]);
  });
  const lineHeights = data.typography.lineHeights as Record<string, number>;
  Object.keys(lineHeights).forEach(function (name) {
    properties['--line-height-' + name] = fmt(lineHeights[name]);
  });
  const weights = data.typography.weights as Record<string, number>;
  Object.keys(weights).forEach(function (name) {
    properties['--font-weight-' + name] = String(weights[name]);
  });
  properties['--font-sans'] = data.typography.sans;
  properties['--font-display'] = data.typography.sans;
  properties['--font-mono'] = data.typography.mono;
  properties['--font-scale'] = '1';
  properties['--root-font-size'] = '100%';

  const space = data.layout.space as Record<string, number>;
  Object.keys(space).forEach(function (step) {
    properties['--space-' + step.replace('.', '-')] = rem(space[step]);
  });
  const control = data.layout.control;
  properties['--density-control'] = rem(control);
  properties['--touch-target'] = rem(
    Math.max(control, data.layout.touchTargetPx / data.layout.rootPx)
  );
  const radius = data.layout.radius as Record<string, number>;
  Object.keys(radius).forEach(function (name) {
    properties['--radius-' + name] = name === 'full' ? '999px' : rem(radius[name]);
  });

  properties['--elevation-sheet'] = theme.shadow.sheet;
  properties['--elevation-menu'] = theme.shadow.menu;
  properties['--elevation-card'] = 'var(--shadow-ios-thumb)';
  properties['--elevation-popover'] = theme.shadow.menu;
  properties['--motion-ease-standard'] = data.motion.ease;

  properties['--motion-fast'] = env.reducedMotion ? '0ms' : data.motion.fast + 'ms';
  properties['--motion-normal'] = env.reducedMotion ? '0ms' : data.motion.normal + 'ms';
  properties['--motion-slow'] = env.reducedMotion ? '0ms' : data.motion.slow + 'ms';
  properties['--motion-scale'] = env.reducedMotion ? '0' : '1';
  properties['--pax-ease'] = data.motion.ease;

  return {
    id: themeId,
    themeColor: theme.canvas,
    scheme: theme.scheme,
    reducedMotion: env.reducedMotion,
    properties: properties,
  };
}

export function parseSelectionWith(data: ThemeData, raw: string | null): ThemeSelection | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    ['accent', 'font', 'size', 'density'].some((key) =>
      Object.prototype.hasOwnProperty.call(record, key)
    )
  ) {
    return { ...data.defaults };
  }
  return {
    theme:
      record.theme === 'system' ||
      (typeof record.theme === 'string' &&
        Object.prototype.hasOwnProperty.call(data.themes, record.theme))
        ? (record.theme as ThemeSelection['theme'])
        : data.defaults.theme,
  };
}

export function applyResolvedTheme(doc: Document, resolved: ResolvedTheme): void {
  const root = doc.documentElement;
  Object.keys(resolved.properties).forEach(function (name) {
    root.style.setProperty(name, resolved.properties[name]);
  });
  root.setAttribute('data-theme', resolved.id);
  root.setAttribute('data-motion', resolved.reducedMotion ? 'reduced' : 'full');
  root.style.colorScheme = resolved.scheme;
  doc.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved.scheme);
  if (resolved.scheme === 'dark') root.classList.add('dark');
  else root.classList.remove('dark');
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved.themeColor);
}

export function resolveTheme(selection: ThemeSelection, env: ThemeEnvironment): ResolvedTheme {
  return resolveThemeWith(themeCatalogue, selection, env);
}

export function parseSelection(raw: string | null): ThemeSelection | null {
  return parseSelectionWith(themeCatalogue, raw);
}
