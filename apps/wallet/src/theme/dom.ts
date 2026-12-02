import { DEFAULT_THEME_COLOR, themeCatalogue } from './catalogue';
import type { ColorScheme } from './schema';

export function currentThemeColor(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document
): string {
  const id = doc?.documentElement.getAttribute('data-theme');
  return id === 'light' || id === 'dark' ? themeCatalogue.themes[id].canvas : DEFAULT_THEME_COLOR;
}

export function currentThemeScheme(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document
): ColorScheme {
  return doc?.documentElement.style.colorScheme === 'light' ? 'light' : 'dark';
}
