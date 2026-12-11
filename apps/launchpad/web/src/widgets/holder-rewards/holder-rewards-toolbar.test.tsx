// @vitest-environment jsdom
import React from 'react';
import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultFilters, defaultOrder } from './holder-rewards-presentation';
import HolderRewardsControls from './holder-rewards-controls';

const tokens = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');

function classesOf(element: Element | null | undefined): string {
  return element?.getAttribute('class') ?? '';
}

function holderRewardsToolbarWrapsOnAPhone() {
  const markup = renderToStaticMarkup(
    <HolderRewardsControls order={defaultOrder} onSortChange={() => {}} view="table" onViewChange={() => {}} filters={defaultFilters} onFiltersChange={() => {}} onExport={() => {}} />
  );
  const container = document.createElement('div');
  container.innerHTML = markup;
  const toolbar = container.querySelector('[role="toolbar"]');
  expect(toolbar).not.toBeNull();
  const toolbarClasses = classesOf(toolbar).split(/\s+/);

  // Below sm the row wraps and never scrolls sideways; from sm up it is the one scrolling row it was.
  expect(toolbarClasses).toContain('flex-wrap');
  expect(toolbarClasses).not.toContain('overflow-x-auto');
  expect(toolbarClasses).toContain('sm:flex-nowrap');
  expect(toolbarClasses).toContain('sm:overflow-x-auto');

  // Nothing inside may refuse to shrink below sm, and the sort pill drops its visible prefix there so
  // sort and pairing share the first row; the select keeps its label for assistive tech.
  for (const element of container.querySelectorAll('[role="toolbar"] *')) {
    expect(classesOf(element).split(/\s+/), classesOf(element)).not.toContain('max-w-none');
  }
  const sort = container.querySelector('select');
  const sortPill = sort?.closest('.sl-field')?.parentElement;
  expect(classesOf(sortPill).split(/\s+/)).toContain('max-sm:[&_label]:sr-only');
  expect(sort?.labels?.[0]?.textContent).toBe('Sort by:');

  // Every control is at least touch-target-min high below sm: each one is a native button or select,
  // which the app-wide narrow-screen rule in tokens.css sizes, and none caps its own height.
  expect(tokens).toMatch(/@media \(max-width: 834px\) \{\s*:where\(\s*button,\s*\[role='button'\],\s*summary,\s*select,[^}]*min-block-size: var\(--sl-touch-target-min\)/);
  const controls = [...container.querySelectorAll('[role="toolbar"] button, [role="toolbar"] select')];
  expect(controls.map(control => (control.tagName === 'SELECT' ? 'select' : control.getAttribute('aria-label') ?? control.textContent))).toEqual(['select', 'Paired with USDL', 'Table view', 'Grid view', 'Filters', 'Download as CSV']);
  for (const control of controls) expect(classesOf(control)).not.toMatch(/(^|\s)(max-h-|max-sm:h-)/);
}
test(holderRewardsToolbarWrapsOnAPhone.name, holderRewardsToolbarWrapsOnAPhone);
