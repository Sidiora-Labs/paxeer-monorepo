import React from 'react';

import * as blobsMock from 'mocks/blobs/blobs';
import { test, expect } from 'playwright/lib';

import Blob from './Blob';

const hooksConfig = {
  router: {
    query: { hash: blobsMock.base1.hash },
  },
};

test('base view +@mobile +@dark-mode', async({ render, mockApiResponse }) => {
  await mockApiResponse('general:blob', blobsMock.base1, { pathParams: { hash: blobsMock.base1.hash } });
  const component = await render(<Blob/>, { hooksConfig });
  await expect(component).toHaveScreenshot();
});

test('without data', async({ render, mockApiResponse }) => {
  await mockApiResponse('general:blob', blobsMock.withoutData, { pathParams: { hash: blobsMock.base1.hash } });
  const component = await render(<Blob/>, { hooksConfig });
  await expect(component).toHaveScreenshot();
});
