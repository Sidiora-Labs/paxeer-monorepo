// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MetaAgOrdersPage from './index';

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

describe('orders page', () => {
  it('r047ShowsOneNoticeAndATerminalLinkStyledAsALinkWithATouchSizedTarget', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(<MetaAgOrdersPage />);
    const text = container.textContent ?? '';
    expect(count(text, /orders are not available yet/gi)).toBe(1);
    expect(count(text, /open the terminal to trade/gi)).toBe(1);
    const link = container.querySelector<HTMLAnchorElement>('a[href="/terminal"]');
    expect(link?.textContent).toBe('Open the terminal to trade');
    expect(link!.closest('p')).toBeNull();
    const classes = link!.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['inline-flex', 'items-center', 'text-accent', 'underline', 'min-h-touch-target-min']));
    expect(container.querySelector('button')).toBeNull();
  });

  it('howItWorksReadsAtSecondaryTextSizeWithoutAGridAroundIt', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(<MetaAgOrdersPage />);
    const title = Array.from(container.querySelectorAll('h2')).find(node => node.textContent === 'How it works')!;
    expect(title.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
    const box = title.parentElement!;
    expect(box.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(box.className).not.toMatch(/text-2xs/);
    expect(container.querySelector('.grid')).toBeNull();
  });
});
