import { NextRequest } from 'next/server';
import { expect, test } from 'vitest';
import { ALLOWED_MEDIA_ORIGINS, mediaSource, safeMediaPath } from '@/lib/security/media-policy';
import { tokenIconCandidates } from '@/lib/token-icons/icons';
import { GET } from './route';

async function disallowed_icon_url_gives_no_source_and_media_route_refuses_it() {
  const address = `0x${'1'.repeat(40)}`;
  for (const source of [
    undefined,
    null,
    '',
    'https://unlisted.invalid/icon.png',
    'https://raw.githubusercontent.com.unlisted.invalid/icon.png',
    'https://user:password@raw.githubusercontent.com/icon.png',
    'http://raw.githubusercontent.com/icon.png',
    'javascript:alert(1)',
    '//raw.githubusercontent.com/icon.png',
  ]) {
    expect(mediaSource(source)).toBeUndefined();
    expect(safeMediaPath(source)).toBe('/wallet/default_icon.webp');
    expect(tokenIconCandidates({ address, icon_url: source })).toEqual([
      `/wallet/api/token-icon/${address}/`,
    ]);
    const request = new NextRequest(
      `https://wallet.invalid/wallet/api/media/?url=${encodeURIComponent(source ?? '')}`
    );
    const response = await GET(request);
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: { code: 'MEDIA_URL_INVALID', message: 'Media URL is not allowed' },
    });
  }
}

function allowed_icon_url_gives_the_same_origin_media_route() {
  for (const origin of ALLOWED_MEDIA_ORIGINS) {
    const source = `${origin}/icon.png?size=32`;
    expect(mediaSource(source)).toBe(`/wallet/api/media/?url=${encodeURIComponent(source)}`);
    expect(safeMediaPath(source)).toBe(`/wallet/api/media/?url=${encodeURIComponent(source)}`);
  }
  const source = 'https://coin-images.coingecko.com/coins/images/279/small/ethereum.png?1696501628';
  expect(ALLOWED_MEDIA_ORIGINS.has(new URL(source).origin)).toBe(true);
  expect(mediaSource(source)).toBe(`/wallet/api/media/?url=${encodeURIComponent(source)}`);
  expect(safeMediaPath(source)).toBe(`/wallet/api/media/?url=${encodeURIComponent(source)}`);
  expect(mediaSource('/tokens/PAX.png')).toBe('/wallet/tokens/PAX.png');
  expect(mediaSource('/wallet/tokens/PAX.png')).toBe('/wallet/tokens/PAX.png');
  expect(safeMediaPath('/tokens/PAX.png')).toBe('/wallet/tokens/PAX.png');
  expect(safeMediaPath('/wallet/tokens/PAX.png')).toBe('/wallet/tokens/PAX.png');
}

function media_and_token_icon_addresses_end_their_paths_before_the_query() {
  const source = 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png?size=32';
  const address = `0x${'2'.repeat(40)}`;
  const paths = [
    mediaSource(source),
    safeMediaPath(source),
    ...tokenIconCandidates({ address, icon_url: source }),
    mediaSource('/api/media?url=' + encodeURIComponent(source)),
    mediaSource('/wallet/api/media?url=' + encodeURIComponent(source)),
    mediaSource('/wallet/api/token-icon/' + address),
  ];
  expect(paths).toHaveLength(7);
  for (const path of paths) {
    expect(path).toBeDefined();
    const url = new URL(path!, 'https://wallet.invalid');
    expect(url.pathname).toMatch(/^\/wallet\/api\/.+\/$/);
    if (url.pathname === '/wallet/api/media/') {
      expect(url.searchParams.get('url')).toBe(source);
    }
  }
}

test(
  disallowed_icon_url_gives_no_source_and_media_route_refuses_it.name,
  disallowed_icon_url_gives_no_source_and_media_route_refuses_it
);
test(
  allowed_icon_url_gives_the_same_origin_media_route.name,
  allowed_icon_url_gives_the_same_origin_media_route
);
test(
  media_and_token_icon_addresses_end_their_paths_before_the_query.name,
  media_and_token_icon_addresses_end_their_paths_before_the_query
);
