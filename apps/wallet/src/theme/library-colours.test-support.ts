import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
export const libraryRoot = path.dirname(require.resolve('konsta/package.json'));

const { default: iosColors } = (await import(
  pathToFileURL(path.join(libraryRoot, 'color-utils/ios-colors.js')).href
)) as { default: (primary: string) => Record<string, string> };

export function libraryProperties(): Record<string, string> {
  const source = ['colors.css', 'glass.css', 'base.css']
    .map((file) => readFileSync(path.join(libraryRoot, 'styles', file), 'utf8'))
    .join('\n');
  const properties = Object.fromEntries(
    [...source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
      name,
      value.trim().replace(/\s+/g, ' '),
    ])
  );
  // The colour plugin derives the iOS primary from the package's brand primary.
  for (const [name, value] of Object.entries(iosColors(properties['--color-brand-primary']))) {
    properties[`--k-color-${name}`] = value;
  }
  return properties;
}

export function libraryColour(value: string): string {
  const properties = libraryProperties();
  return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    if (!Object.hasOwn(properties, name)) throw new Error(`Unknown library property ${name}`);
    return libraryColour(properties[name]);
  });
}
