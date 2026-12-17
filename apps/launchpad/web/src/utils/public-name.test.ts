import { expect, it } from 'vitest';
import { publicName } from './public-name';

it('falls back to the wallet for the reserved brand only', () => {
  expect(publicName(' @Incipio ')).toBeNull();
  expect(publicName('incipio')).toBeNull();
  expect(publicName('Ink')).toBe('Ink');
});
