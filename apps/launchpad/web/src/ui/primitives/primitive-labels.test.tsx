// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { SortHeader } from './controls';
import { StatTile } from './data';

const noop = () => {};

function parse(markup: string) {
  return new DOMParser().parseFromString(markup, 'text/html');
}

function classes(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  return element!.className.split(/\s+/).filter(Boolean);
}

/** A label in the look: no forced case, no letter spacing, muted, never semibold. */
function expectQuietLabel(names: string[], size: string) {
  expect(names).not.toContain('uppercase');
  expect(names.filter(name => /^tracking-/.test(name))).toEqual([]);
  expect(names).toContain(size);
  expect(names).not.toContain('font-semibold');
}

test('tableHeaderKeepsTheCallersCase', () => {
  const doc = parse(
    renderToStaticMarkup(
      <table>
        <thead>
          <tr>
            <SortHeader label="Market cap" onSort={noop} />
            <SortHeader label="24h volume" sort="desc" onSort={noop} align="right" />
            <SortHeader label="Rank / Holder" />
          </tr>
        </thead>
      </table>
    )
  );
  const [sortable, sorted, plain] = [...doc.querySelectorAll('th')];
  for (const th of [sortable, sorted, plain]) {
    const names = classes(th);
    expectQuietLabel(names, 'text-sm');
    expect(names).toContain('font-normal');
    expect(names).not.toContain('text-text-faint');
  }
  expect(classes(sortable)).toContain('text-text-muted');
  expect(classes(plain)).toContain('text-text-muted');
  for (const button of doc.querySelectorAll('th button')) {
    const names = classes(button);
    expect(names).not.toContain('uppercase');
    expect(names.filter(name => /^tracking-/.test(name))).toEqual([]);
  }
  // The words stay as the caller wrote them, the arrow follows the word, aria-sort stays.
  expect(sortable.querySelector('button > span > span')?.textContent).toBe('Market cap');
  expect(sorted.querySelector('button > span > span')?.textContent).toBe('24h volume');
  expect(sorted.getAttribute('aria-sort')).toBe('descending');
  expect(sortable.hasAttribute('aria-sort')).toBe(false);
  const inner = sorted.querySelector('button > span')!;
  expect(inner.firstElementChild?.tagName).toBe('SPAN');
  expect(inner.lastElementChild?.tagName.toLowerCase()).toBe('svg');
  expect(plain.querySelector('button')).toBeNull();
  expect(plain.querySelector('svg')).toBeNull();
});

test('statLabelIsSentenceCase', () => {
  const doc = parse(
    renderToStaticMarkup(
      <dl>
        <StatTile label="Total volume" value="$1.2K" />
        <StatTile label="Holders" value={null} size="row" />
      </dl>
    )
  );
  const labels = [...doc.querySelectorAll('dt')];
  expect(labels.map(label => label.textContent)).toEqual(['Total volume', 'Holders']);
  for (const label of labels) {
    const names = classes(label);
    expectQuietLabel(names, 'text-xs');
    expect(names).toContain('text-text-muted');
    expect(names).not.toContain('text-text-faint');
  }
});
