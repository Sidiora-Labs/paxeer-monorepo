// @vitest-environment jsdom
import React, { act } from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import TerminalSubNav, { terminalViews, type TerminalView } from './sub-nav';

// jsdom has no layout: a 390 px wide strip holds five 100 px tabs side by side, moved by the strip's scrollLeft.
const STRIP_WIDTH = 390;
const TAB_WIDTH = 100;
const scrollOffsets = new WeakMap<Element, number>();
const scrollLeft = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
const boundingBox = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect');

function rect(left: number, width: number): DOMRect {
  return { left, right: left + width, top: 0, bottom: 40, width, height: 40, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(Element.prototype, 'scrollLeft', {
    configurable: true,
    get(this: Element) { return scrollOffsets.get(this) ?? 0; },
    set(this: Element, value: number) { scrollOffsets.set(this, Math.max(0, Math.min(value, terminalViews.length * TAB_WIDTH - STRIP_WIDTH))); },
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Element) {
      const strip = this.closest('nav');
      if (this === strip) return rect(0, STRIP_WIDTH);
      const item = this.closest('li');
      if (!strip || !item) return rect(0, 0);
      const index = Array.from(item.parentElement?.children ?? []).indexOf(item);
      return rect(index * TAB_WIDTH - strip.scrollLeft, TAB_WIDTH);
    },
  });
});

afterAll(() => {
  if (scrollLeft) Object.defineProperty(Element.prototype, 'scrollLeft', scrollLeft);
  if (boundingBox) Object.defineProperty(Element.prototype, 'getBoundingClientRect', boundingBox);
});

function mount(active: TerminalView) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<TerminalSubNav active={active} />));
  const strip = () => container.querySelector('nav')!;
  const tab = (label: string) => Array.from(container.querySelectorAll('a')).find(link => link.textContent === label)!;
  const visible = (label: string) => {
    const tabBox = tab(label).getBoundingClientRect(), stripBox = strip().getBoundingClientRect();
    return tabBox.left >= stripBox.left && tabBox.right <= stripBox.right;
  };
  return {
    root, strip, tab, visible,
    rerender: (next: TerminalView) => act(() => root.render(<TerminalSubNav active={next} />)),
    unmount: () => { act(() => root.unmount()); container.remove(); },
  };
}

describe('TerminalSubNav on a narrow strip', () => {
  it('terminalActiveTabScrolledIntoView', () => {
    // Trenches is the last tab and starts at 400 px, past the 390 px strip.
    const trenches = mount('trenches');
    try {
      expect(trenches.tab('Trenches').getAttribute('aria-current')).toBe('page');
      expect(trenches.visible('Trenches')).toBe(true);
      expect(trenches.strip().scrollLeft).toBeGreaterThan(0);
      // Moving to the first tab brings it back into view.
      trenches.rerender('trending');
      expect(trenches.visible('Trending')).toBe(true);
    } finally {
      trenches.unmount();
    }
    // A tab that is already visible leaves the strip where it is.
    const trending = mount('trending');
    try {
      expect(trending.visible('Trending')).toBe(true);
      expect(trending.strip().scrollLeft).toBe(0);
    } finally {
      trending.unmount();
    }
  });
});
