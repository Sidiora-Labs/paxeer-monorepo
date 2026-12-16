// @vitest-environment jsdom

import { fireEvent } from '@testing-library/react';
import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, test } from 'vitest';

import ChartFigures from './ChartFigures';

test('pages the series newest first without changing chart order', function pagesTheSeries() {
  const items = Array.from({ length: 26 }, (_, index) => ({ date: new Date(Date.UTC(2025, 0, index + 1)), value: index }));
  const { container } = render(<ChartFigures items={ items } units="Gwei"/>);
  expect(container.querySelector('thead')?.textContent).toContain('Value (Gwei)');
  expect(container.querySelectorAll('tbody tr')).toHaveLength(25);
  expect(container.querySelector('tbody td')?.textContent).toBe('2025-01-26');
  fireEvent.click(container.querySelector('[data-header-pagination] [data-control="next"]')!);
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(container.querySelector('tbody td:last-child')?.textContent).toBe('0');
  fireEvent.click(container.querySelector('[data-footer-pagination] [data-control="first"]')!);
  expect(container.querySelector('tbody td')?.textContent).toBe('2025-01-26');
  expect(items[0].value).toBe(0);
});

test('retains period bounds and marks approximate values', function retainsPeriodBounds() {
  const items = [ { date: new Date('2025-02-01'), date_to: new Date('2025-02-28'), value: 0.000001, isApproximate: true } ];
  const { container } = render(<ChartFigures items={ items }/>);
  expect(container.querySelector('tbody td')?.textContent).toBe('2025-02-01 – 2025-02-28');
  expect(container.querySelector('tbody td:last-child')?.textContent).toBe('≈ 0.000001');
});
