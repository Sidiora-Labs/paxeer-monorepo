// @vitest-environment jsdom

import { fireEvent } from '@testing-library/react';
import React from 'react';

import { marketStyleRules } from 'ui/home/marketData.test-utils';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, test, vi } from 'vitest';

import { Image } from './image';

function expectLoading(container: HTMLElement) {
  expect(container.querySelector('[data-loading]')).not.toBeNull();
  expect(marketStyleRules(container.querySelector('img')!)).toContain('display:none');
}

function expectLoaded(container: HTMLElement) {
  expect(container.querySelector('[data-loading]')).toBeNull();
  expect(marketStyleRules(container.querySelector('img')!)).toContain('display:block');
}

test('keeps a cached image visible when it loads before passive effects', () => {
  const onLoad = vi.fn();
  const loadOnAttach = (image: HTMLImageElement | null) => {
    if (image) {
      image.dispatchEvent(new Event('load'));
    }
  };

  const { container } = render(<Image ref={ loadOnAttach } src="/first.png" alt="Logo" onLoad={ onLoad }/>);

  expect(onLoad).toHaveBeenCalledTimes(1);
  expectLoaded(container);
});

test('shows the skeleton again until the replacement loads', () => {
  const { container, rerender, getByAltText } = render(<Image src="/first.png" alt="Logo"/>);
  fireEvent.load(getByAltText('Logo'));
  expectLoaded(container);

  rerender(<Image src="/second.png" alt="Logo"/>);
  expect(getByAltText('Logo').getAttribute('src')).toBe('/second.png');
  expectLoading(container);
  fireEvent.load(getByAltText('Logo'));
  expectLoaded(container);
});

test('waits for a new source set even when the default source stays the same', () => {
  const { container, rerender, getByAltText } = render(<Image src="/first.png" alt="Logo"/>);
  fireEvent.load(getByAltText('Logo'));
  expectLoaded(container);

  rerender(<Image src="/first.png" srcSet="/large.png 2x" alt="Logo"/>);
  expect(getByAltText('Logo').getAttribute('srcset')).toBe('/large.png 2x');
  expectLoading(container);
  fireEvent.load(getByAltText('Logo'));
  expectLoaded(container);
});

test('ignores a late load from the previous source', () => {
  const { container, rerender, getByAltText } = render(<Image src="/first.png" alt="Logo"/>);
  const previous = getByAltText('Logo');

  rerender(<Image src="/second.png" alt="Logo"/>);
  expect(getByAltText('Logo')).not.toBe(previous);
  fireEvent.load(previous);
  expectLoading(container);
  fireEvent.load(getByAltText('Logo'));
  expectLoaded(container);
});

test('shows the fallback and calls the error handler once when loading fails', () => {
  const onError = vi.fn();
  const { container, getByAltText, getByText } = render(
    <Image src="/broken.png" alt="Logo" fallback="Unavailable" onError={ onError }/>,
  );

  fireEvent.error(getByAltText('Logo'));
  expect(onError).toHaveBeenCalledTimes(1);
  expect(getByText('Unavailable')).toBeTruthy();
  expect(container.querySelector('img, [data-loading]')).toBeNull();
});

test('replaces a failed image with a working one', () => {
  const fallback = <span>Unavailable</span>;
  const { container, rerender, getByAltText, queryByText } = render(
    <Image src="/broken.png" alt="Logo" fallback={ fallback }/>,
  );
  fireEvent.error(getByAltText('Logo'));
  expect(queryByText('Unavailable')).not.toBeNull();

  rerender(<Image src="/second.png" alt="Logo" fallback={ fallback }/>);
  expectLoading(container);
  fireEvent.load(getByAltText('Logo'));
  expect(queryByText('Unavailable')).toBeNull();
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/second.png');
  expectLoaded(container);
});

test('shows the fallback immediately without a source', () => {
  const { container, getByText } = render(<Image alt="Logo" fallback="Unavailable"/>);

  expect(getByText('Unavailable')).toBeTruthy();
  expect(container.querySelector('img, [data-loading]')).toBeNull();
});
