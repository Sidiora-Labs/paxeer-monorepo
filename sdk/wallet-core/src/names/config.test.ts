import { describe, expect, test } from 'vitest';
import { namesConfig, readPnsContracts, type NamesEnvironment, type NamesPorts } from './index.js';

const all = {
  controller: `0x${'Ab'.repeat(20)}`,
  publicResolver: `0x${'22'.repeat(20)}`,
  reverseRegistrar: `0x${'33'.repeat(20)}`,
};
const keys = ['controller', 'publicResolver', 'reverseRegistrar'] as const;

test('all three valid settings enable names as one immutable group', () => {
  const config = namesConfig(all);
  expect(config).toMatchObject({ enabled: true, missing: [], invalid: [] });
  expect(config.contracts).toEqual({ ...all, controller: all.controller.toLowerCase() });
  expect(Object.isFrozen(config)).toBe(true);
  expect(Object.isFrozen(config.contracts)).toBe(true);
});

test('no settings select the native service for every role', () => {
  const native = '0x0000000000000000000000000000000000001028';
  expect(namesConfig()).toEqual(namesConfig({}));
  expect(Object.isFrozen(namesConfig().contracts)).toBe(true);
  expect(namesConfig({})).toMatchObject({
    enabled: true,
    contracts: { controller: native, publicResolver: native, reverseRegistrar: native },
    missing: [],
    invalid: [],
  });
});

describe('partial names configuration', () => {
  for (let mask = 1; mask < 7; mask++) {
    test(`identifies the missing settings for combination ${mask}`, () => {
      const env: NamesEnvironment = {};
      keys.forEach((key, index) => {
        if (mask & (1 << index)) env[key] = all[key];
      });
      const missing = keys.filter((key) => !env[key]);
      const config = namesConfig(env);
      expect(config).toMatchObject({ enabled: false, contracts: null, missing, invalid: [] });
      const ports: NamesPorts = {
        config: () => config,
        chainId: 125,
        getProvider: () => {
          throw new Error('Unexpected chain read');
        },
      };
      expect(() => readPnsContracts(ports)).toThrow(`missing ${missing.join(', ')}`);
    });
  }
});

test.each(keys)('invalid %s disables the entire group and identifies that setting', (key) => {
  for (const value of ['0x1234', `0x${'gg'.repeat(20)}`, `0x${'00'.repeat(20)}`]) {
    expect(namesConfig({ ...all, [key]: value })).toMatchObject({
      enabled: false,
      contracts: null,
      missing: [],
      invalid: [key],
    });
  }
  expect(namesConfig({ ...all, [key]: ' ' })).toMatchObject({
    enabled: false,
    contracts: null,
    missing: [key],
    invalid: [],
  });
});
