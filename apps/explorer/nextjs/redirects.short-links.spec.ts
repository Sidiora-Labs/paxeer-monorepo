import { unstable_getResponseFromNextConfig } from 'next/dist/experimental/testing/server/config-testing-utils';

import { expect, it } from 'vitest';

import nextConfig from '../next.config';

const origin = 'https://example.test';
const hash = '0x' + 'ab'.repeat(32);
const paths = [
  '/tx/' + hash, '/address/0x1234', '/block/125', '/block/' + hash, '/token/0x1234', '/token/0x1234/instance/7',
  '/txs', '/blocks', '/tokens', '/accounts', '/verified-contracts', '/search-results', '/stats', '/pools', '/pools/0x1234',
  '/feed', '/feed/market/7', '/feed/update/' + hash,
];

async function response(path: string) {
  return unstable_getResponseFromNextConfig({ url: origin + path, nextConfig });
}

it.each(paths)('redirects %s directly to the mounted page', async(path) => {
  for (const ending of [ '', '/' ]) {
    const result = await response(path + ending + '?tab=logs&q=a%2Fb');
    expect(result.status).toBe(307);
    expect(result.headers.get('location')).toBe(origin + '/explorer' + path + '?tab=logs&q=a%2Fb');
  }
  expect((await response('/explorer' + path)).headers.has('location')).toBe(false);
});

it.each([
  '/made-up', '/tx', '/tx/one/two', '/txs-extra', '/blocks/5', '/tokens/1', '/pools/a/b',
  '/token/a/instance', '/token/a/instance/b/c', '/feed/market', '/feed/update/a/b',
  '/api/tx/0xabc', '/api/v2/search', '/explorer/tx/0xabc', '//other.host', '/tx//other.host',
])('leaves %s outside the short routes', async(path) => {
  expect((await response(path)).headers.has('location')).toBe(false);
});

it.each([ '%2F%2Fother.host', '%5C%5Cother.host', '%2f%5cother.host', 'https%3A%2F%2Fother.host' ])(
  'keeps encoded separators in %s on the same origin',
  async(value) => {
    const result = await response('/tx/' + value);
    expect(result.status).toBe(307);
    const target = new URL(result.headers.get('location')!);
    expect(target.origin).toBe(origin);
    expect(target.pathname).toBe('/explorer/tx/' + value);
  },
);

it('keeps the existing trailing slash normalization on mounted pages', async() => {
  const result = await response('/explorer/tx/0xabc/');
  expect(result.status).toBe(308);
  expect(result.headers.get('location')).toBe(origin + '/explorer/tx/0xabc');
});
