import * as yup from 'yup';

import { expect, it } from 'vitest';

import { adProviders } from './adProviders';

const adsSchema = yup.object(adProviders);

it.each([ 'NEXT_PUBLIC_AD_BANNER_PROVIDER', 'NEXT_PUBLIC_AD_TEXT_PROVIDER' ])('explains the disabled fallback for %s', (name) => {
  expect(() => adsSchema.validateSync({ [name]: 'unknown' })).toThrow(/ads disabled/i);
  expect(adsSchema.isValidSync({})).toBe(true);
  expect(adsSchema.isValidSync({ [name]: 'none' })).toBe(true);
});
