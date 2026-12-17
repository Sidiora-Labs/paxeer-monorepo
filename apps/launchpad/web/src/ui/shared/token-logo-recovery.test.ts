// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { metadataApiUrl } from '@/core/sdk-config';
import TokenLogo from './token-logo';
import './token-image.test';

function clearedTokenLogo() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const addressA = '0x1111111111111111111111111111111111111111';
  const addressB = '0x2222222222222222222222222222222222222222';
  const render = (tokenAddress: string) => act(() => root.render(createElement(TokenLogo, {
    tokenAddress,
    symbol: 'TOKEN',
    size: 40,
    className: 'test-logo',
  })));
  const image = () => {
    const element = container.querySelector('img');
    if (!element) throw new Error('TokenLogo did not render an image');
    return element;
  };

  const expectThumbnail = (address: string) => {
    const url = new URL(image().src, 'https://localhost');
    expect(url.pathname).toBe('/_next/image');
    expect(url.searchParams.get('url')).toBe(metadataApiUrl(`/logo/${address}.png`));
    expect(image().getAttribute('loading')).toBe('lazy');
    expect(image().srcset).toMatch(/ 1x, .* 2x$/);
  };

  try {
    render(addressA);
    expectThumbnail(addressA);
    render('');
    expect(image().getAttribute('src')).toBe('/shadcn.png');
    render(addressB);
    expectThumbnail(addressB);
    expect(image().alt).toBe('TOKEN');
    expect(image().width).toBe(40);
    expect(image().height).toBe(40);
    expect(image().classList.contains('test-logo')).toBe(true);

    act(() => { image().dispatchEvent(new Event('error')); });
    expect(image().getAttribute('src')).toBe('/shadcn.png');
    render(addressB);
    expect(image().getAttribute('src')).toBe('/shadcn.png');
    render('');
    expect(image().getAttribute('src')).toBe('/shadcn.png');
    render(addressB);
    expectThumbnail(addressB);
    render(addressA);
    expectThumbnail(addressA);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
}

test(clearedTokenLogo.name, clearedTokenLogo);
