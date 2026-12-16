import React from 'react';

import * as advancedFilterMock from 'mocks/advancedFilter/advancedFilter';
import { test, expect } from 'playwright/lib';

import AdvancedFilter from './AdvancedFilter';

test('base view +@dark-mode', async({ render, mockApiResponse, mockTextAd }) => {
  await mockTextAd();
  await mockApiResponse('general:advanced_filter', advancedFilterMock.baseResponse);
  await mockApiResponse('general:tokens', { items: [], next_page_params: null }, { queryParams: { limit: '7', q: '' } });
  await mockApiResponse('general:advanced_filter_methods', [], { queryParams: { q: '' } });

  const component = await render(<AdvancedFilter/>);

  await expect(component).toHaveScreenshot();
});

test('column controls remain available for empty results +@mobile', async({ render, mockApiResponse, page }) => {
  await mockApiResponse('general:advanced_filter', { ...advancedFilterMock.baseResponse, items: [] });
  await mockApiResponse('general:tokens', { items: [], next_page_params: null }, { queryParams: { limit: '7', q: '' } });
  await mockApiResponse('general:advanced_filter_methods', [], { queryParams: { q: '' } });

  const component = await render(<AdvancedFilter/>);
  const card = component.locator('[data-scan-table-card]');
  await expect(card.getByText('There are no matching entries')).toBeVisible();
  await expect(card.getByRole('button', { name: 'filter by Age' })).toBeEnabled();
  const more = card.getByRole('button', { name: 'More actions' });
  if (await more.isVisible()) {
    await more.click();
  }
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('dialog', { name: 'Visible columns' }).getByText('Amount', { exact: true }).click();
  await expect(card.getByRole('button', { name: 'filter by Amount' })).toHaveCount(0);
});
