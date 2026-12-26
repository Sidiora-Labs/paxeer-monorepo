import React from 'react';

import * as validatorsMock from 'mocks/validators/zilliqa';
import { test, expect } from 'playwright/lib';

import ValidatorDetails from './ValidatorDetails';

test('base view +@mobile', async({ render }) => {
  const component = await render(<ValidatorDetails data={ validatorsMock.validatorDetails } isLoading={ false }/>);

  await expect(component).toHaveScreenshot();
});
