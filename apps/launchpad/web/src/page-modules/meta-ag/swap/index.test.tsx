// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MetaAgSwapModule from './index';
import { metadata } from '@/app/meta-ag/swap/page';

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

describe('best-route swap page', () => {
  it('r045NamesTheBestRouteSwapPageAndStatesItsNoticeOnce', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(<MetaAgSwapModule />);
    expect(container.querySelector('h1')?.textContent).toBe('Best-route swap');
    expect(metadata.title).toBe('Best-route swap');
    const text = container.textContent ?? '';
    expect(count(text, /swaps are not available yet/gi)).toBe(1);
    expect(count(text, /use classic swap to trade/gi)).toBe(1);
    expect(container.querySelector('a[href="/swap"]')?.textContent).toContain('Classic swap');
  });
});
