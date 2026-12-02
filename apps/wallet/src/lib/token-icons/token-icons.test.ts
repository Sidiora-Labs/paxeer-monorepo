import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { CROSSVERSE_TOKEN_MAP } from '../api';
import { TOKENS } from '../constants';
import { ALLOWED_MEDIA_ORIGINS, safeMediaPath } from '../security/media-policy';
import { BUNDLED_TOKEN_ICONS, tokenIconCandidates, tokenMonogram } from './icons';

function icon_of_a_listed_token_is_a_bundled_file_that_exists() {
  const publicRoot = path.resolve(__dirname, '../../../public');
  const sourceRoot = path.resolve(
    __dirname,
    '../../../../perps/apps/web/public/assets/static/symbol_logo'
  );
  const symbols = ['PAX', 'SID', 'USDC', 'USDT', 'ETH', 'SOL', 'BNB'];
  const expected: Record<string, string> = { native: '/wallet/tokens/PAX.png' };
  for (const token of Object.values(TOKENS)) {
    const symbol = ['WPAX', 'WPAX9'].includes(token.symbol) ? 'PAX' : token.symbol;
    if (token.address && symbols.includes(symbol)) {
      expected[token.address.toLowerCase()] = `/wallet/tokens/${symbol}.png`;
    }
  }
  for (const [address, symbol] of Object.entries(CROSSVERSE_TOKEN_MAP)) {
    expected[address.toLowerCase()] = `/wallet/tokens/${symbol.toUpperCase()}.png`;
  }
  expect(BUNDLED_TOKEN_ICONS).toEqual(expected);
  expect(tokenIconCandidates(TOKENS.PAX)).toEqual(['/wallet/tokens/PAX.png']);
  expect(BUNDLED_TOKEN_ICONS[TOKENS.WPAX9.address!.toLowerCase()]).toBe('/wallet/tokens/PAX.png');
  expect(BUNDLED_TOKEN_ICONS[TOKENS.USDL.address!.toLowerCase()]).toBeUndefined();

  for (const [key, icon] of Object.entries(BUNDLED_TOKEN_ICONS)) {
    expect(key === 'native' || /^0x[0-9a-f]{40}$/.test(key)).toBe(true);
    expect(icon).toMatch(/^\/wallet\/tokens\/[A-Z]+\.png$/);
    expect(safeMediaPath(icon)).toBe(icon);
    const asset = path.resolve(publicRoot, icon.slice('/wallet/'.length));
    expect(asset.startsWith(`${publicRoot}${path.sep}`)).toBe(true);
    expect(statSync(asset).isFile()).toBe(true);
  }
  for (const symbol of symbols) {
    const asset = path.join(publicRoot, 'tokens', `${symbol}.png`);
    const bytes = readFileSync(asset);
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(bytes).toEqual(readFileSync(path.join(sourceRoot, `${symbol}.png`)));
  }
}

function icon_candidates_follow_the_fixed_order() {
  const address = TOKENS.USDC.address!;
  const icon_url = 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png';
  expect(ALLOWED_MEDIA_ORIGINS.has(new URL(icon_url).origin)).toBe(true);
  expect(tokenIconCandidates({ address, icon_url })).toEqual([
    '/wallet/tokens/USDC.png',
    '/wallet/api/media/?url=https%3A%2F%2Fraw.githubusercontent.com%2FPaxeer-Network%2Fbrand%2Fmain%2Ficon.png',
    `/wallet/api/token-icon/${address.toLowerCase()}/`,
  ]);
  expect(tokenIconCandidates({ address: TOKENS.MTX.address, icon_url })).toEqual([
    safeMediaPath(icon_url),
    `/wallet/api/token-icon/${TOKENS.MTX.address!.toLowerCase()}/`,
  ]);
  expect(tokenIconCandidates({ address, icon_url: '/tokens/SID.png' })).toEqual([
    '/wallet/tokens/USDC.png',
    '/wallet/tokens/SID.png',
    `/wallet/api/token-icon/${address.toLowerCase()}/`,
  ]);
  expect(tokenIconCandidates({})).toEqual([]);
}

function icon_link_of_an_origin_outside_the_policy_is_left_out() {
  const icon_url = 'https://sidiora.fun/icon.png';
  expect(ALLOWED_MEDIA_ORIGINS.has(new URL(icon_url).origin)).toBe(false);
  const address = TOKENS.MTX.address!;
  const candidates = tokenIconCandidates({ address, icon_url });
  expect(candidates).toEqual([`/wallet/api/token-icon/${address.toLowerCase()}/`]);
  expect(candidates).not.toContain(icon_url);
  expect(candidates).not.toContain('/wallet/default_icon.webp');
  for (const source of [undefined, null, '', '/wallet/default_icon.webp', '/default_icon.webp']) {
    expect(tokenIconCandidates({ icon_url: source })).toEqual([]);
  }
}

function monogram_is_built_from_the_symbol() {
  expect(tokenMonogram('sid')).toBe('SI');
  expect(tokenMonogram('p')).toBe('P');
  expect(tokenMonogram('$9-pax')).toBe('9P');
  expect(tokenMonogram('7')).toBe('7');
  expect(tokenMonogram('---')).toBe('TK');
  expect(tokenMonogram('')).toBe('TK');
  expect(tokenMonogram(null)).toBe('TK');
  expect(tokenMonogram(undefined)).toBe('TK');
}

test(
  icon_of_a_listed_token_is_a_bundled_file_that_exists.name,
  icon_of_a_listed_token_is_a_bundled_file_that_exists
);
test(icon_candidates_follow_the_fixed_order.name, icon_candidates_follow_the_fixed_order);
test(
  icon_link_of_an_origin_outside_the_policy_is_left_out.name,
  icon_link_of_an_origin_outside_the_policy_is_left_out
);
test(monogram_is_built_from_the_symbol.name, monogram_is_built_from_the_symbol);
