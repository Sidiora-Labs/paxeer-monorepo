// @vitest-environment jsdom
import React, { act, type ComponentType } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import DocsLayout from './layout';
import DocsIndexPage from './page';
import { DOC_LINKS } from './doc-links';
import TermsPage from './terms/page';
import PrivacyPage from './privacy/page';
import TrademarkGuidelinesPage from './trademark-guidelines/page';
import DMCAPage from './dmca/page';
import DoNotSellPage from './do-not-sell/page';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
const mounted: Array<{ root: Root; container: HTMLElement }> = [];
afterEach(() => { for (const { root, container } of mounted.splice(0)) { act(() => root.unmount()); container.remove(); } });

const DOCUMENTS: ReadonlyArray<{ href: string; Page: ComponentType }> = [
  { href: '/docs/terms', Page: TermsPage },
  { href: '/docs/privacy', Page: PrivacyPage },
  { href: '/docs/trademark-guidelines', Page: TrademarkGuidelinesPage },
  { href: '/docs/dmca', Page: DMCAPage },
  { href: '/docs/do-not-sell', Page: DoNotSellPage },
];

function mount(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}

function classesOf(element: Element | null | undefined): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

/** The rules of the docs style sheet: selector text (with its at-rule, if any) to declarations. */
const DOCS_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'docs.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function rule(selector: string, atRule?: string): Record<string, string> {
  const text = atRule ? blockAfter(DOCS_CSS, atRule) : topLevel(DOCS_CSS);
  const declarations: Record<string, string> = {};
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = splitSelectors(match[1]).map(part => part.trim().replace(/\s+/g, ' '));
    if (!selectors.includes(selector)) continue;
    for (const declaration of match[2].split(';')) {
      const index = declaration.indexOf(':');
      if (index > 0) declarations[declaration.slice(0, index).trim()] = declaration.slice(index + 1).trim();
    }
  }
  return declarations;
}
/** A selector list split at its top-level commas (not those inside `:is()` and the like). */
function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const character of list) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) { parts.push(current); current = ''; } else current += character;
  }
  return [...parts, current];
}
/** The style sheet without its at-rule blocks: the rules that apply at every width. */
function topLevel(text: string): string {
  let result = '';
  let index = 0;
  while (index < text.length) {
    const at = text.indexOf('@', index);
    if (at < 0) { result += text.slice(index); break; }
    result += text.slice(index, at);
    const open = text.indexOf('{', at);
    let depth = 0;
    let end = open;
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      if (text[end] === '}') depth -= 1;
      if (depth === 0) break;
    }
    index = end + 1;
  }
  return result;
}
/** The body of the first at-rule block whose prelude starts with `atRule`. */
function blockAfter(text: string, atRule: string): string {
  const start = text.indexOf(atRule);
  if (start < 0) return '';
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, index);
  }
  return '';
}

const BLOCKS = new Set(['ARTICLE', 'SECTION', 'DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'NAV', 'ASIDE']);
/** The text a reader gets from an element: block boundaries read as a space, runs of white space as one. */
function readText(node: Node): string {
  const parts: string[] = [];
  const walk = (current: Node) => {
    if (current.nodeType === Node.TEXT_NODE) { parts.push(current.textContent ?? ''); return; }
    if (current.nodeType !== Node.ELEMENT_NODE) return;
    const block = BLOCKS.has((current as Element).tagName);
    if (block) parts.push(' ');
    current.childNodes.forEach(walk);
    if (block) parts.push(' ');
  };
  walk(node);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

describe('/docs index', () => {
  it('docsIndexListsDocumentsAsIconRows', () => {
    const container = mount(<DocsLayout><DocsIndexPage /></DocsLayout>);
    const article = container.querySelector('article')!;

    // The section's heading row with its hairline, and one sentence saying what it holds.
    const heading = article.querySelector('h1')!;
    expect(heading.textContent).toBe('Documentation');
    expect(classesOf(heading.closest('[data-docs-heading-row]'))).toContain('sl-hairline');
    const intro = article.querySelector('[data-docs-intro]')!;
    expect(intro.tagName).toBe('P');
    expect(intro.textContent).toBe('incipio is a place to create and trade coins on the Paxeer network.');

    // One group, with a heading row of the same kind, holding every document we have.
    const groups = Array.from(article.querySelectorAll('section[data-docs-group]'));
    expect(groups).toHaveLength(1);
    const groupHeading = groups[0].querySelector('h2')!;
    expect(groupHeading.textContent).toBe('Terms and policies');
    expect(classesOf(groupHeading.closest('[data-docs-heading-row]'))).toContain('sl-hairline');
    expect(groups[0].getAttribute('aria-labelledby')).toBe(groupHeading.id);

    const rows = Array.from(groups[0].querySelectorAll('ul > li'));
    expect(rows).toHaveLength(DOC_LINKS.length);
    rows.forEach((row, index) => {
      const { href, label, summary } = DOC_LINKS[index];
      // No rules between rows: the space separates them.
      expect(classesOf(row)).not.toContain('sl-hairline');
      // The whole row is the link: 56 px high, a hover fill and a rounded edge.
      const links = row.querySelectorAll('a');
      expect(links).toHaveLength(1);
      const link = links[0];
      expect(link.getAttribute('href')).toBe(href);
      // (Its height comes from its content and padding, so a wrapped line grows it instead of overflowing.)
      expect(classesOf(link)).toEqual(expect.arrayContaining(['flex', 'items-center', 'py-2', 'rounded-sm', 'hover:bg-surface-2']));
      // A square tile with a hairline edge holding a small line icon in the muted role.
      const tile = link.querySelector('[data-docs-tile]')!;
      expect(tile).not.toBeNull();
      expect(tile.getAttribute('aria-hidden')).toBe('true');
      expect(classesOf(tile)).toEqual(expect.arrayContaining(['sl-docs-tile', 'size-control-height-sm', 'text-text-muted']));
      const icon = tile.querySelector('svg')!;
      expect(icon).not.toBeNull();
      expect(classesOf(icon)).toContain('size-icon-sm');
      // The name over one muted line.
      const [name, line] = Array.from(link.querySelectorAll('[data-docs-row-text] > span'));
      expect(name.textContent).toBe(label);
      expect(classesOf(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-text']));
      expect(line.textContent).toBe(summary);
      expect(classesOf(line)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    });

    // The tile's edge and corner come from the docs style sheet.
    expect(rule('.sl-documents .sl-docs-tile')).toMatchObject({
      border: 'var(--sl-edge-width) solid var(--sl-surface-3)',
      'border-radius': 'var(--sl-radius-direction)',
    });
  });

  it('docsIndexShowsNoSideNavigation', () => {
    const index = mount(<DocsLayout><DocsIndexPage /></DocsLayout>);
    expect(index.querySelector('aside')).toBeNull();
    expect(index.querySelector('nav[aria-label="Documentation"]')).toBeNull();
    // The way back stays.
    expect(Array.from(index.querySelectorAll('a')).some(link => link.getAttribute('href') === '/' && link.textContent === 'Back to incipio')).toBe(true);

    // A document page keeps the navigation column beside its body, naming the page it shows.
    for (const { href, Page } of DOCUMENTS) {
      const page = mount(<DocsLayout><Page /></DocsLayout>);
      const nav = page.querySelector('aside nav[aria-label="Documentation"]')!;
      expect(nav).not.toBeNull();
      const links = Array.from(nav.querySelectorAll('a')).filter(link => link.getAttribute('href') !== '/docs');
      expect(links.map(link => link.getAttribute('href'))).toEqual(DOC_LINKS.map(link => link.href));
      expect(links.filter(link => link.getAttribute('aria-current') === 'page').map(link => link.getAttribute('href'))).toEqual([href]);
      expect(nav.querySelector('a[href="/docs"]')?.textContent).toBe('Documentation');
      expect(page.querySelector('aside')!.nextElementSibling?.querySelector('article.prose-legal')).not.toBeNull();
    }
  });
});

describe('/docs document pages', () => {
  it('docsDocumentTitleAndDateLine', () => {
    for (const { Page } of DOCUMENTS) {
      const container = mount(<DocsLayout><Page /></DocsLayout>);
      const article = container.querySelector('article.prose-legal')!;
      const [title, date] = Array.from(article.children);
      expect(title.tagName).toBe('H1');
      expect(title.textContent).not.toBe('');
      expect(date.tagName).toBe('P');
      expect(classesOf(date)).toContain('updated');
      expect(date.textContent).toMatch(/^Last Updated: \d{2} [A-Z][a-z]+ \d{4}$/);
    }

    // Title 32 px bold; 24 px under it the date line in 16 px semibold.
    expect(rule('.sl-documents .prose-legal h1')).toMatchObject({
      'font-size': 'var(--sl-text-2xl)',
      'line-height': 'var(--sl-leading-2xl)',
      'font-weight': 'var(--sl-weight-bold)',
      color: 'var(--sl-text)',
    });
    expect(rule('.sl-documents .prose-legal p.updated')).toMatchObject({
      'margin-block': 'var(--sl-space-6) 0',
      'font-size': 'var(--sl-text-md)',
      'line-height': 'var(--sl-leading-md)',
      'font-weight': 'var(--sl-weight-semibold)',
    });
    // The body: 16 px on a 24 px line, paragraphs 24 px apart; headings 20 px semibold with 32 px above.
    expect(rule('.sl-documents .prose-legal')).toMatchObject({
      'font-size': 'var(--sl-text-md)',
      'line-height': 'var(--sl-leading-md)',
      'max-inline-size': '72ch',
    });
    expect(rule('.sl-documents .prose-legal :is(p, ul, ol, table, .sl-docs-table) + :is(p, ul, ol, h3, .sl-docs-table)')).toMatchObject({
      'margin-block-start': 'var(--sl-space-6)',
    });
    expect(rule('.sl-documents .prose-legal h2')).toMatchObject({
      'margin-block': 'var(--sl-space-8) var(--sl-space-4)',
      'font-size': 'var(--sl-text-lg)',
      'line-height': 'var(--sl-leading-lg)',
      'font-weight': 'var(--sl-weight-semibold)',
    });
    // Links underlined in primary text.
    expect(rule('.sl-documents .prose-legal a')).toMatchObject({ color: 'var(--sl-text)', 'text-decoration-line': 'underline' });
    // At phone width the title is 28 px.
    expect(rule('.sl-documents .prose-legal h1', '@media (width < 40rem)')).toMatchObject({
      'font-size': 'calc(var(--sl-text-xl) + var(--sl-space-1))',
    });
  });

  it('docsTablesAreHairlineRows', () => {
    const container = mount(<DocsLayout><TermsPage /></DocsLayout>);
    const tables = Array.from(container.querySelectorAll('article table'));
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      // Each table scrolls sideways inside its own box, never the page; the box can be reached by keyboard.
      const box = table.parentElement!;
      expect(classesOf(box)).toContain('sl-docs-table');
      expect(box.getAttribute('tabindex')).toBe('0');
      expect(box.getAttribute('role')).toBe('region');
      expect(box.getAttribute('aria-label')).not.toBe('');
      // No filled header row: header cells sit in the rows they name.
      expect(table.querySelector('thead')).toBeNull();
      for (const row of Array.from(table.querySelectorAll('tbody > tr'))) {
        const cells = Array.from(row.children);
        expect(cells.map(cell => cell.tagName)).toEqual(['TH', 'TD']);
        expect(cells[0].getAttribute('scope')).toBe('row');
      }
    }

    // Rows separated by hairlines, no outer box, 14 px cells with 16 px padding, top-aligned.
    expect(rule('.sl-documents .prose-legal table')).toMatchObject({ 'border-collapse': 'collapse', border: '0' });
    expect(rule('.sl-documents .prose-legal tr + tr :is(th, td)')).toMatchObject({
      'border-block-start': 'var(--sl-edge-width) solid var(--sl-surface-3)',
    });
    expect(rule('.sl-documents .prose-legal :is(th, td)')).toMatchObject({
      padding: 'var(--sl-space-4)',
      'vertical-align': 'top',
      'font-size': 'var(--sl-text-base)',
      'line-height': 'var(--sl-leading-base)',
      'text-align': 'start',
      background: 'none',
    });
    expect(rule('.sl-documents .prose-legal th')).toMatchObject({ 'font-weight': 'var(--sl-weight-normal)' });
    expect(rule('.sl-documents .sl-docs-table')).toMatchObject({ 'overflow-x': 'auto' });
  });

  it('docsWordingIsUnchanged', () => {
    for (const { href, Page } of DOCUMENTS) {
      const container = mount(<Page />);
      const articles = container.querySelectorAll('article');
      expect(articles).toHaveLength(1);
      // The snapshot holds the length and digest of the text, taken on the tree before this presentation change.
      const text = readText(articles[0]);
      expect({ length: text.length, sha256: createHash('sha256').update(text).digest('hex') }).toMatchSnapshot(href);
    }
  });
});
