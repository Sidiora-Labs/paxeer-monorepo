import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import type tailwindPostcss from '@tailwindcss/postcss';

// Compile the real globals.css (with tokens.css) through the app's own CSS compiler and read
// which cascade layer each focus rule lands in.
const appDir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const postcssPlugin = require.resolve('@tailwindcss/postcss');
type Stylesheet = Parameters<NonNullable<Extract<ReturnType<typeof tailwindPostcss>, { postcssPlugin: string }>['Once']>>[0];
type CssRule = Parameters<Parameters<Stylesheet['walkRules']>[0]>[0];
const postcss = createRequire(postcssPlugin)('postcss') as { parse(css: string): Stylesheet };
const nodeEntry = createRequire(postcssPlugin).resolve('@tailwindcss/node');
const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
  compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
};

const source = readFileSync(`${appDir}/globals.css`, 'utf8');
const UTILITIES = ['outline-none', 'focus-visible:outline-none', 'focus-visible:outline-offset-0', 'focus:border-danger'];

async function stylesheet(extra: string[] = []): Promise<Stylesheet> {
  const compiler = await compile(source, { base: appDir, onDependency() {} });
  return postcss.parse(compiler.build([...UTILITIES, ...extra]));
}

/** Name of the cascade layer a rule sits in, or null when it is unlayered. */
function layerOf(rule: CssRule): string | null {
  type Ancestor = { type: string; name?: string; params?: string; parent?: Ancestor };
  for (let node = rule.parent as unknown as Ancestor | undefined; node; node = node.parent) {
    if (node.type === 'atrule' && node.name === 'layer') return node.params!.trim();
  }
  return null;
}

const FOCUS = /:focus(-visible|-within)?\b/;
const RING = /^(outline|outline-color|outline-style|outline-width|border-color)$/;

/** Every compiled rule that draws or removes a focus ring or edge. */
function ringRules(css: Stylesheet): Array<{ selector: string; layer: string | null }> {
  const rules: Array<{ selector: string; layer: string | null }> = [];
  css.walkRules(rule => {
    if (!FOCUS.test(rule.selector)) return;
    if (!rule.nodes.some(node => node.type === 'decl' && RING.test(node.prop))) return;
    rules.push({ selector: rule.selector.replace(/\s+/g, ' '), layer: layerOf(rule) });
  });
  return rules;
}

function globalsHoldNoUnlayeredFocusRing() {
  expect(source).not.toMatch(/^:focus-visible/m);
}

async function everyFocusRingRuleIsLayered() {
  // The toast library injects its own unlayered stylesheet, so the toast ring override has to stay unlayered to beat it.
  const unlayered = ringRules(await stylesheet()).filter(rule => rule.layer === null && !rule.selector.startsWith('[data-sonner-toaster]'));
  expect(unlayered).toEqual([]);
}

async function focusUtilitiesOverrideEveryRingRule() {
  const css = await stylesheet();
  const order = css.nodes.find(node => node.type === 'atrule' && (node as { name: string }).name === 'layer' && !(node as { nodes?: unknown }).nodes) as { params: string } | undefined;
  const layers = order!.params.split(',').map(name => name.trim());
  expect(layers.at(-1)).toBe('utilities');
  const rules = ringRules(css);
  const authored = rules.filter(rule => rule.layer !== 'utilities' && !rule.selector.startsWith('[data-sonner-toaster]'));
  for (const rule of authored) {
    expect(rule.layer, rule.selector).not.toBeNull();
    expect(layers.indexOf(rule.layer!), rule.selector).toBeGreaterThanOrEqual(0);
    expect(layers.indexOf(rule.layer!), rule.selector).toBeLessThan(layers.indexOf('utilities'));
  }
  // The field ring and the pointer-focus resets are component rules, below the utilities.
  const fieldRules = authored.filter(rule => rule.selector.includes('.sl-field') || rule.selector.includes('data-pointer-focus'));
  expect(fieldRules.length).toBeGreaterThanOrEqual(4);
  for (const rule of fieldRules) expect(rule.layer, rule.selector).toBe('components');
  // The utilities a component reaches for to change the ring are emitted in the utilities layer.
  const utilities = rules.filter(rule => rule.layer === 'utilities').map(rule => rule.selector);
  expect(utilities.some(selector => selector.includes('focus-visible\\:outline-none'))).toBe(true);
  expect(utilities.some(selector => selector.includes('focus\\:border-danger'))).toBe(true);
}

async function oneRuleDrawsTheFocusRing() {
  const drawing: Array<{ selector: string; layer: string | null }> = [];
  (await stylesheet()).walkRules(rule => {
    if (!/^(:where\()?:focus-visible\)?$/.test(rule.selector.trim())) return;
    if (!rule.nodes.some(node => node.type === 'decl' && node.prop === 'outline')) return;
    drawing.push({ selector: rule.selector, layer: layerOf(rule) });
  });
  expect(drawing).toEqual([{ selector: ':where(:focus-visible)', layer: 'base' }]);
}

// Controls that remove the outline with a utility. Utilities sit above the one base ring, so each such control either
// draws its own ring with a focus utility that sets the outline style, or is listed here with the reason it needs none.
const OUTLINE_REMOVED_ON_PURPOSE: Array<{ file: string; snippet: string; reason: string }> = [
  { file: 'ui/primitives/controls.tsx', snippet: "'min-w-0 flex-1 bg-transparent text-base text-text outline-none", reason: 'input inside the .sl-field shell, which draws the ring' },
  { file: 'widgets/coin/holders-filters.tsx', snippet: 'bg-transparent text-sm text-text outline-none', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'widgets/profile/activity-tab.tsx', snippet: 'bg-transparent text-sm text-text outline-none', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'shell/global-search-parts.tsx', snippet: 'text-text placeholder:text-text-faint outline-none', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'shell/global-search-parts.tsx', snippet: 'text-text placeholder:text-text-muted outline-none', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'shell/embedded-sign-in.tsx', snippet: 'bg-transparent text-base text-text outline-none placeholder:text-text-faint', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'widgets/trading/tv-chart.tsx', snippet: 'focus-visible:after:outline-2', reason: 'the ring is drawn on the ::after layer above the chart canvas' },
  { file: 'ui/primitives/states.tsx', snippet: 'tabIndex={autoFocus ? -1 : undefined}', reason: 'heading outside the tab order, focused by script to announce the state' },
  { file: 'ui/shared/platform-rules-modal.tsx', snippet: 'font-semibold text-md text-text leading-tight outline-none!', reason: 'focused by script only, not a Tab stop' },
  { file: 'ui/primitives/overlays.tsx', snippet: "'text-md font-semibold text-text outline-none!'", reason: 'focused by script only, not a Tab stop' },
  { file: 'shell/mobile-bottom-nav.tsx', snippet: '<h2 tabIndex={-1} data-autofocus className="text-md font-semibold text-text outline-none!">', reason: 'focused by script only, not a Tab stop' },
  { file: 'widgets/trading/trade-panel-parts.tsx', snippet: 'bg-transparent text-md font-semibold text-text tabular-nums placeholder:text-text-faint outline-none', reason: 'input inside a .sl-field wrapper, which draws the ring' },
  { file: 'widgets/social/callout-card.tsx', snippet: 'whitespace-pre-wrap break-words text-base text-text outline-none', reason: 'expanded text outside the tab order, focused by script after Show more' },
  { file: 'widgets/social/callouts-rail.tsx', snippet: 'tabIndex={-1}', reason: 'list outside the tab order, focused by script after scrolling to the top' },
];
// A leading or trailing `!` is the important form of the same utility.
const OUTLINE_REMOVED = /(^|[\s'"`])(?:[\w-]+:)*!?outline-(none|hidden)!?(?=[\s'"`]|$)/;
const OUTLINE_STYLE_ON_FOCUS = /(^|[\s'"`])(?:[\w-]+:)*(focus|focus-visible|focus-within):(?:[\w-]+:)*!?outline-(solid|dashed|dotted|double)!?(?=[\s'"`]|$)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

function everyOutlineNoneControlKeepsAKeyboardRing() {
  const srcDir = dirname(appDir);
  const unexplained: string[] = [];
  const used = new Set<(typeof OUTLINE_REMOVED_ON_PURPOSE)[number]>();
  for (const path of sourceFiles(srcDir)) {
    const file = relative(srcDir, path).split('\\').join('/');
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!OUTLINE_REMOVED.test(line) || OUTLINE_STYLE_ON_FOCUS.test(line)) return;
      const nearby = lines.slice(Math.max(0, index - 3), index + 1).join('\n');
      const allowed = OUTLINE_REMOVED_ON_PURPOSE.find(entry => entry.file === file && nearby.includes(entry.snippet));
      if (allowed) used.add(allowed);
      else unexplained.push(`${file}:${index + 1}: ${line.trim().slice(0, 160)}`);
    });
  }
  expect(unexplained).toEqual([]);
  expect(OUTLINE_REMOVED_ON_PURPOSE.filter(entry => !used.has(entry)).map(entry => entry.file)).toEqual([]);
}

// Two text fields that drew their own ring with focus-visible utilities. A text field matches :focus-visible on a click
// too, and utilities sit above the pointer-focus reset in the components layer, so those utilities drew a ring on click.
// Without them the field takes the one base ring from the keyboard and the reset removes it on a click.
const LEFTOVER_FIELDS: Array<{ file: string; marker: string; markup: string }> = [
  { file: 'widgets/chat/dm-thread.tsx', marker: '<textarea id={`edit-${message.id}`}', markup: '<textarea></textarea>' },
  { file: 'widgets/terminal/left-rail/discovery-panel.tsx', marker: 'id={filterId}', markup: '<input type="search">' },
];
const OUTLINE_UTILITY = /^(?:[\w-]+:)*!?(?:outline|ring)(?:-[\w\[\]().%-]+)?!?$/;

/** Class names of the element whose source contains the marker. */
function classesOf(file: string, marker: string): string[] {
  const text = readFileSync(join(dirname(appDir), file), 'utf8');
  const at = text.indexOf(marker);
  expect(at, `${file}: ${marker}`).toBeGreaterThanOrEqual(0);
  // Both fields are self-closing JSX elements; arrow functions inside them contain a bare `>`.
  const element = text.slice(at, text.indexOf('/>', at));
  const match = /className="([^"]*)"/.exec(element);
  expect(match, `${file}: className`).not.toBeNull();
  return match![1].split(/\s+/).filter(Boolean);
}

async function leftoverFieldsDrawNoRingOnClick() {
  const { JSDOM } = await import('jsdom');
  for (const field of LEFTOVER_FIELDS) {
    const classes = classesOf(field.file, field.marker);
    // No utility on the field draws or removes an outline: the base ring and the components-layer reset decide.
    expect(classes.filter(name => OUTLINE_UTILITY.test(name)), field.file).toEqual([]);
    const css = await stylesheet(classes);
    const own = new Set(classes.map(name => `.${name.replace(/[^a-zA-Z0-9_-]/g, char => `\\${char}`)}`));
    const fieldUtilities = ringRules(css).filter(rule => rule.layer === 'utilities' && [...own].some(selector => rule.selector.startsWith(selector)));
    expect(fieldUtilities, field.file).toEqual([]);
    // On a pointer focus the components-layer reset removes the outline from this field.
    const dom = new JSDOM(`<!doctype html><html data-pointer-focus><body>${field.markup}</body></html>`);
    const element = dom.window.document.body.firstElementChild as HTMLElement;
    element.className = classes.join(' ');
    element.focus();
    expect(dom.window.document.activeElement).toBe(element);
    const resets: string[] = [];
    css.walkRules(rule => {
      if (layerOf(rule) !== 'components' || !rule.selector.includes('data-pointer-focus')) return;
      if (!rule.nodes.some(node => node.type === 'decl' && node.prop === 'outline' && node.value.trim() === 'none')) return;
      if (rule.selectors.some(selector => element.matches(selector))) resets.push(rule.selector);
    });
    expect(resets.length, field.file).toBeGreaterThan(0);
  }
}

test(globalsHoldNoUnlayeredFocusRing.name, globalsHoldNoUnlayeredFocusRing);
test(everyFocusRingRuleIsLayered.name, everyFocusRingRuleIsLayered);
test(focusUtilitiesOverrideEveryRingRule.name, focusUtilitiesOverrideEveryRingRule);
test(oneRuleDrawsTheFocusRing.name, oneRuleDrawsTheFocusRing);
test(everyOutlineNoneControlKeepsAKeyboardRing.name, everyOutlineNoneControlKeepsAKeyboardRing);
test(leftoverFieldsDrawNoRingOnClick.name, leftoverFieldsDrawNoRingOnClick);
