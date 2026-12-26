import { expect, it } from 'vitest';

import schema from './schema';

const settings = {
  NEXT_PUBLIC_APP_HOST: 'test',
  NEXT_PUBLIC_API_HOST: 'test',
  NEXT_PUBLIC_NETWORK_NAME: 'Test',
  NEXT_PUBLIC_NETWORK_ID: '125',
};

it.each([ '', 'true', 'false' ])('accepts the browser wallet setting %s', async(value) => {
  const env = { ...settings, NEXT_PUBLIC_INJECTED_WALLET: value };
  await expect(schema.validate(env, { stripUnknown: false })).resolves.toMatchObject({ NEXT_PUBLIC_INJECTED_WALLET: value });
});

it('explains unknown wallet settings', async() => {
  const env = { ...settings, NEXT_PUBLIC_INJECTED_WALLET: 'yes' };
  await expect(schema.validate(env, { stripUnknown: false })).rejects.toThrow(/NEXT_PUBLIC_INJECTED_WALLET.*true.*false/);
});
