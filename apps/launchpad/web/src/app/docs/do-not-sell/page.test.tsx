// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import DoNotSellPage from './page';

function page(): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<DoNotSellPage />);
  return host;
}

/** Element children and non-blank text runs: what a flex container lays out as items. */
function flexItems(element: Element): Node[] {
  return Array.from(element.childNodes).filter(node => node.nodeType === Node.ELEMENT_NODE || (node.textContent ?? '').trim() !== '');
}

test('doNotSellSentenceIsOneFlexItem', () => {
  const host = page();
  const button = host.querySelector('button[data-cookie-preferences]');
  expect(button).not.toBeNull();
  const item = button!.closest('li')!;
  expect(item).not.toBeNull();
  // The list rows are running text, not flex rows: the section hangs each row's dash marker in its start
  // padding, so the sentence and its control lay out as one line of prose in the one list item.
  const section = item.closest('[class*="[&_li]:"]');
  expect(section).not.toBeNull();
  expect(section!.className).not.toMatch(/\[&_li\]:(inline-)?flex\b/);
  expect(section!.className.split(/\s+/)).toEqual(expect.arrayContaining(['[&_li]:relative', '[&_li]:ps-4', '[&_li]:before:absolute']));

  // The text before the control, the control and the rest of the sentence share one flex item.
  const items = flexItems(item);
  expect(items).toHaveLength(1);
  const sentence = items[0] as Element;
  expect(sentence.contains(button)).toBe(true);
  expect(sentence.textContent).toMatch(/^Choose “Cookie preferences” in the footer of any page, or Cookie preferences here, to reopen the cookie notice/);

  // The control flows as inline text and takes its touch area from a positioned pseudo-element.
  const classes = button!.className.split(/\s+/);
  expect(classes).not.toContain('inline-flex');
  expect(classes).not.toContain('min-w-touch-target-min');
  expect(classes).toEqual(expect.arrayContaining(['relative', '!min-h-0', '!min-w-0', 'whitespace-nowrap', 'after:absolute', 'after:min-h-touch-target-min', 'after:min-w-touch-target-min']));
});

test('doNotSellOtherListItemsAreUnchanged', () => {
  // The document's own list items: the page also carries the documents' navigation beside the article.
  const host = page().querySelector('article')!;
  const links = Array.from(host.querySelectorAll('li a'));
  expect(links.map(link => link.textContent?.trim())).toEqual(['https://t.me/Sidiorafunsupport', 'allaboutcookies.org']);
  for (const link of links) expect(link.className).toBe('inline-flex min-w-touch-target-min items-center text-accent underline');
  expect(host.querySelectorAll('li')).toHaveLength(9);
});
