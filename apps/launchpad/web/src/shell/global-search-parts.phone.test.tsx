// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { expect, test } from 'vitest';
import { PaletteInput, RememberRecentViews } from './global-search-parts';

/** The project's own stylesheet compiled for the given class names (as platform-rules-modal.review.test.tsx does). */
async function compiledCss(classes: string[]) {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));
  const appDir = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDir, 'globals.css'), 'utf8'), {
    base: appDir,
    loadStylesheet: async (id: string, base: string) => {
      const path =
        id === 'tailwindcss'
          ? join(tailwindDir, 'index.css')
          : id.startsWith('tailwindcss/')
            ? join(tailwindDir, id.slice('tailwindcss/'.length))
            : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
  });
  return compiler.build(classes);
}

interface Rule { selector: string; conditions: string[]; layered: boolean; body: string }

/** Flattens the stylesheet (nested or not) into style rules with the at-rules that enclose them. */
function rules(source: string): Rule[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Rule[] = [];
  const stack: Array<{ at: boolean; text: string }> = [];
  const selector = () => {
    let current: string | null = null;
    for (const entry of stack) {
      if (entry.at) continue;
      current = current === null ? entry.text : entry.text.includes('&') ? entry.text.replace(/&/g, current) : `${current} ${entry.text}`;
    }
    return current;
  };
  const emit = (body: string) => {
    const owner = selector();
    if (owner === null || !body.trim()) return;
    out.push({
      selector: owner,
      conditions: stack.filter(entry => entry.at && entry.text.startsWith('@media')).map(entry => entry.text),
      layered: stack.some(entry => entry.at && entry.text.startsWith('@layer')),
      body: body.trim(),
    });
  };
  let buffer = '';
  for (const char of css) {
    if (char === '{') {
      const cut = buffer.lastIndexOf(';');
      emit(buffer.slice(0, cut + 1));
      const head = buffer.slice(cut + 1).trim();
      stack.push({ at: head.startsWith('@'), text: head });
      buffer = '';
    } else if (char === '}') {
      emit(buffer);
      stack.pop();
      buffer = '';
    } else {
      buffer += char;
    }
  }
  return out;
}

interface Device { width: number; pointer: 'fine' | 'coarse' }
const phone: Device = { width: 390, pointer: 'coarse' };
const narrowMouse: Device = { width: 390, pointer: 'fine' };
/** The widest screen the page's own touch-target rule (`max-width: 834px`) reaches. */
const touchEdge: Device = { width: 834, pointer: 'fine' };
const desktop: Device = { width: 1440, pointer: 'fine' };

const px = (value: string) => (value.endsWith('rem') ? parseFloat(value) * 16 : parseFloat(value));

/** Evaluates the media features this stylesheet uses; anything else never matches. */
function matches(condition: string, device: Device): boolean {
  const query = condition.replace(/^@media\s*/, '');
  return query.split(/\s+and\s+/).every(part => {
    const feature = part.trim().replace(/^\(|\)$/g, '');
    let match = /^width\s*(<|<=|>=|>)\s*([\d.]+(?:px|rem))$/.exec(feature);
    if (match) {
      const limit = px(match[2]);
      return { '<': device.width < limit, '<=': device.width <= limit, '>=': device.width >= limit, '>': device.width > limit }[match[1]]!;
    }
    match = /^(max|min)-width:\s*([\d.]+(?:px|rem))$/.exec(feature);
    if (match) return match[1] === 'max' ? device.width <= px(match[2]) : device.width >= px(match[2]);
    match = /^(?:any-)?pointer:\s*(\w+)$/.exec(feature);
    if (match) return match[1] === device.pointer;
    return false;
  });
}

const escapeClass = (name: string) => `.${name.replace(/[^a-zA-Z0-9_-]/g, char => `\\${char}`)}`;

function declarations(body: string, property: string) {
  return body.split(';').map(entry => entry.trim()).filter(entry => entry.startsWith(`${property}:`)).map(entry => {
    const value = entry.slice(property.length + 1).trim();
    return { value: value.replace(/\s*!important$/, ''), important: /!important$/.test(value) };
  });
}

const tokens = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
function token(name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens);
  if (!match) throw new Error(`missing ${name}`);
  return match[1].trim();
}
function resolvePx(value: string): number {
  const variable = /^var\((--[\w-]+)\)$/.exec(value);
  if (variable) return resolvePx(token(variable[1]));
  return px(value);
}

/** Logical and physical names of the same size on a horizontal page. */
const aliases: Record<string, string[]> = {
  'min-block-size': ['min-height'], 'min-height': ['min-block-size'],
  'min-inline-size': ['min-width'], 'min-width': ['min-inline-size'],
};

/**
 * The value a property computes to for an element carrying `classes`: the last matching utility
 * wins among normal declarations, an unlayered page rule (`pageRule`) beats every normal layered
 * one, and an important layered declaration beats it.
 */
function computed(all: Rule[], classes: string[], property: string, device: Device, pageRule?: (rule: Rule) => boolean) {
  const names = [property, ...(aliases[property] ?? [])];
  let normal: string | null = null;
  let important: string | null = null;
  let page: string | null = null;
  for (const rule of all) {
    if (!rule.conditions.every(condition => matches(condition, device))) continue;
    const own = classes.some(name => rule.selector.split(',').some(part => part.trim() === escapeClass(name)));
    if (own) {
      for (const entry of names.flatMap(name => declarations(rule.body, name))) {
        if (entry.important) important = entry.value;
        else normal = entry.value;
      }
    } else if (!rule.layered && pageRule?.(rule)) {
      for (const entry of names.flatMap(name => declarations(rule.body, name))) page = entry.value;
    }
  }
  return important ?? page ?? normal;
}

function searchInput() {
  const html = renderToStaticMarkup(
    <PaletteInput value="pax" onChange={() => {}} inputRef={{ current: null }} onKeyDown={() => {}}
      listId="results" activeId={undefined} onPaste={() => {}} pasteState="idle" />,
  );
  const node = document.createElement('div');
  node.innerHTML = html;
  return node.querySelector<HTMLInputElement>('input[role="combobox"]')!;
}

async function searchInputsAreSixteenPixelsOnAPhone() {
  // The dialog (a sheet on phones) and the /search page both draw their one text field with PaletteInput.
  for (const file of ['src/shell/global-search.tsx', 'src/page-modules/search/index.tsx']) {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(source, file).toMatch(/<PaletteInput\b/);
    expect(source, file).not.toMatch(/<input\b/);
  }
  const input = searchInput();
  const classes = input.className.split(/\s+/).filter(Boolean);
  const all = rules(await compiledCss(classes));
  for (const device of [phone, narrowMouse, touchEdge, { width: 1440, pointer: 'coarse' } as Device]) {
    const size = computed(all, classes, 'font-size', device);
    expect(size, JSON.stringify(device)).not.toBeNull();
    expect(resolvePx(size!), JSON.stringify(device)).toBeGreaterThanOrEqual(16);
  }
  // Desktop keeps the present size.
  const desk = computed(all, classes, 'font-size', desktop);
  expect(desk).toBe('var(--sl-text-base)');
  expect(resolvePx(token('--sl-text-base'))).toBe(14);
}

async function rememberCheckboxIsNotInflated() {
  const node = document.createElement('div');
  node.innerHTML = renderToStaticMarkup(<RememberRecentViews remember privateMode={false} onChange={() => {}} />);
  const checkbox = node.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const label = checkbox.closest('label')!;
  const boxClasses = checkbox.className.split(/\s+/).filter(Boolean);
  const labelClasses = label.className.split(/\s+/).filter(Boolean);
  const all = rules(await compiledCss([...boxClasses, ...labelClasses]));
  // The page's touch-target rule for phones that also reaches every input.
  const touchRule = (rule: Rule) => /:where\([^)]*\binput:not/.test(rule.selector) && /min-block-size:\s*var\(--sl-touch-target-min\)/.test(rule.body);
  expect(all.some(rule => !rule.layered && touchRule(rule))).toBe(true);
  const target = resolvePx(token('--sl-touch-target-min'));
  expect(target).toBe(44);
  const icon = resolvePx(token('--sl-icon-md'));

  for (const device of [phone, narrowMouse, touchEdge, desktop]) {
    const where = JSON.stringify(device);
    // The box keeps the icon size: no touch-target minimum reaches it.
    for (const property of ['min-block-size', 'min-inline-size']) {
      const value = computed(all, boxClasses, property, device, touchRule);
      if (value !== null) expect(resolvePx(value), `${where} ${property}`).toBeLessThanOrEqual(icon);
    }
    for (const property of ['width', 'height']) {
      const value = computed(all, boxClasses, property, device);
      expect(value, `${where} ${property}`).not.toBeNull();
      expect(resolvePx(value!), `${where} ${property}`).toBe(icon);
    }
  }
  // The label row is the touch target where the page asks for one.
  for (const device of [phone, narrowMouse, touchEdge]) {
    const value = computed(all, labelClasses, 'min-height', device);
    expect(value, JSON.stringify(device)).not.toBeNull();
    expect(resolvePx(value!), JSON.stringify(device)).toBeGreaterThanOrEqual(target);
  }
  expect(label.contains(checkbox)).toBe(true);
}

test(searchInputsAreSixteenPixelsOnAPhone.name, searchInputsAreSixteenPixelsOnAPhone);
test(rememberCheckboxIsNotInflated.name, rememberCheckboxIsNotInflated);
