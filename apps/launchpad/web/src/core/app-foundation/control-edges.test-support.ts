import { JSDOM } from 'jsdom';
import { expect } from 'vitest';

export function assertControlEdges(markup: string): string {
  const fragment = JSDOM.fragment(markup);
  const container = fragment.ownerDocument.createElement('div');
  container.appendChild(fragment);
  for (const element of container.querySelectorAll('[class]')) {
    const edges = [...element.classList].filter(name => /^(?:hover:)?border(?:-|$)/.test(name) && name !== 'border-0' && name !== 'border-none');
    if (edges.length === 0) continue;
    const field = element.matches('input, select, textarea');
    const fieldGroup = element.classList.contains('sl-field') && !!element.querySelector('input, select, textarea');
    const fileBox = !!element.querySelector(':scope > input[type="file"]');
    expect(fieldGroup || fileBox || element.matches('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"]')).toBe(true);
    const segmented = element.matches('[role="radiogroup"] > button[role="radio"]');
    const textField = element.matches('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]');
    const text = [...element.childNodes].some(function drawnText(node): boolean {
      if (node.nodeType === 3) return !!node.textContent?.trim();
      if (node.nodeType !== 1) return false;
      const child = node as Element;
      return !child.matches('.sr-only, [hidden]') && [...child.childNodes].some(drawnText);
    });
    const identified = textField
      ? element.hasAttribute('placeholder')
      : element.matches('select') || text || !!element.querySelector('svg, img');
    const failed = element.getAttribute('aria-invalid') === 'true' || (fieldGroup || fileBox) && !!element.querySelector('[aria-invalid="true"]');
    const color = segmented ? 'border-transparent'
      : failed ? 'border-danger'
        : fieldGroup || fileBox || element.matches('input[type="file"]') ? 'border-surface-3'
          : identified ? field ? 'border-surface-3' : 'border-transparent'
            : 'border-control-edge';
    expect(edges.sort()).toEqual(['border', color].sort());
    element.classList.remove(...edges);
  }
  return container.innerHTML;
}
