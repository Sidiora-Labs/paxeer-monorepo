import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { GET as points } from '../app/api/points/balance/[address]/route';
import { GET as addressName } from '../app/api/pns/api/v1/addresses/[address]/route';

const APP = 'https://wallet.example';
const POINTS = 'https://points-indexer.example';
const PNS = 'https://names-indexer.example';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const POINTS_PATH = `/points/balance/${ADDRESS}`;
const NAME_PATH = `/api/v1/addresses/${ADDRESS}`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function originFetch(answers: Readonly<Record<string, { status: number; body: string }>>) {
  const upstream = vi.fn<typeof fetch>(async (input) => {
    if (!(input instanceof Request) || !Object.hasOwn(answers, input.url)) {
      throw new Error('Unexpected upstream request');
    }
    const answer = answers[input.url];
    return new Response(answer.body, {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', upstream);
  return upstream;
}

function readPoints() {
  return points(new NextRequest(`${APP}/wallet/api${POINTS_PATH}`), {
    params: Promise.resolve({ address: ADDRESS }),
  });
}

function readName() {
  return addressName(new NextRequest(`${APP}/wallet/api/pns${NAME_PATH}`), {
    params: Promise.resolve({ address: ADDRESS }),
  });
}

async function points_read_answers_503_until_its_origin_is_configured() {
  const upstream = originFetch({
    [`${POINTS}${POINTS_PATH}`]: { status: 200, body: '{"balance":"42"}' },
  });
  for (const value of [
    undefined,
    '',
    'not-an-address',
    'ftp://points-indexer.example',
    `${POINTS}/`,
    `${POINTS}/points`,
    `${POINTS}?query=value`,
    `${POINTS}#fragment`,
    'https://user:password@points-indexer.example',
  ]) {
    vi.stubEnv('POINTS_API_ORIGIN', value);
    const response = await readPoints();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: 'points_service_not_configured', message: 'Points service is not configured' },
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(upstream).not.toHaveBeenCalled();
  }
}

async function points_read_reaches_the_configured_origin_and_no_other() {
  for (const origin of [POINTS, 'http://points-alternate.example:8123']) {
    vi.stubEnv('POINTS_API_ORIGIN', origin);
    const upstream = originFetch({
      [`${origin}${POINTS_PATH}`]: { status: 200, body: '{"balance":"42"}' },
    });
    const response = await readPoints();
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request));
    const outgoing = upstream.mock.calls[0][0];
    expect(outgoing).toBeInstanceOf(Request);
    if (!(outgoing instanceof Request)) throw new Error('Expected an upstream Request');
    expect(outgoing.method).toBe('GET');
    expect(outgoing.url).toBe(`${origin}${POINTS_PATH}`);
    expect(new URL(outgoing.url).origin).toBe(origin);
  }
}

async function points_read_passes_the_answer_of_its_origin_on() {
  vi.stubEnv('POINTS_API_ORIGIN', POINTS);
  for (const answer of [
    { status: 200, body: '{"balance":"42","address":"' + ADDRESS + '"}' },
    { status: 404, body: '{"error":{"code":"balance_not_found"}}' },
  ]) {
    const upstream = originFetch({ [`${POINTS}${POINTS_PATH}`]: answer });
    const response = await readPoints();
    expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request));
    expect(response.status).toBe(answer.status);
    expect(await response.text()).toBe(answer.body);
  }
}

async function points_origin_and_name_origin_do_not_stand_in_for_each_other() {
  const pointsBody = '{"balance":"42"}';
  const nameBody = '{"name":"example.pax"}';
  const upstream = originFetch({
    [`${POINTS}${POINTS_PATH}`]: { status: 200, body: pointsBody },
    [`${PNS}${NAME_PATH}`]: { status: 200, body: nameBody },
  });
  vi.stubEnv('PNS_API_ORIGIN', PNS);
  vi.stubEnv('POINTS_API_ORIGIN', undefined);
  const pointsUnavailable = await readPoints();
  expect(pointsUnavailable.status).toBe(503);
  expect(await pointsUnavailable.json()).toEqual({
    error: { code: 'points_service_not_configured', message: 'Points service is not configured' },
  });
  expect(upstream).not.toHaveBeenCalled();
  const nameResponse = await readName();
  expect(nameResponse.status).toBe(200);
  expect(await nameResponse.text()).toBe(nameBody);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(upstream.mock.calls[0][0]).toMatchObject({ url: `${PNS}${NAME_PATH}` });

  vi.stubEnv('PNS_API_ORIGIN', undefined);
  vi.stubEnv('POINTS_API_ORIGIN', POINTS);
  const nameUnavailable = await readName();
  expect(nameUnavailable.status).toBe(503);
  expect(await nameUnavailable.json()).toEqual({
    error: { code: 'name_service_not_configured', message: 'Name service is not configured' },
  });
  expect(upstream).toHaveBeenCalledTimes(1);
  const pointsResponse = await readPoints();
  expect(pointsResponse.status).toBe(200);
  expect(await pointsResponse.text()).toBe(pointsBody);
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(upstream.mock.calls[1][0]).toMatchObject({ url: `${POINTS}${POINTS_PATH}` });
}

async function points_origin_setting_is_named_in_the_files_of_a_release() {
  const root = path.resolve(__dirname, '../../../..');
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
  const example = read('apps/wallet/.env.example');
  const variables = read('docs/release/variables/app-wallet.md');
  const readme = read('apps/wallet/README.md');
  const api = read('docs/wallet/app/api/README.md');
  const definition = read('deploy/projects/wallet/wallet-pwa.kvx');
  for (const source of [example, variables, readme, api, definition]) {
    expect(source).toContain('POINTS_API_ORIGIN');
  }
  expect(example).toMatch(/^PNS_API_ORIGIN=\nPOINTS_API_ORIGIN=$/m);
  expect(variables).toMatch(
    /\| `POINTS_API_ORIGIN`\s*\|[^\n]*503[^\n]*`src\/server\/wallet-read-proxy.ts`/
  );
  expect(readme).toMatch(/\| `POINTS_API_ORIGIN`\s*\| run\s*\|[^\n]*points_service_not_configured/);
  expect(api).toMatch(
    /\| `\/api\/points\/balance\/\[address\]`[^\n]*`POINTS_API_ORIGIN`[^\n]*503[^\n]*points_service_not_configured/
  );
  expect(definition).toMatch(/^POINTS_API_ORIGIN = "env:WALLET_WALLET_PWA_POINTS_API_ORIGIN"$/m);
  expect(definition).toMatch(
    /^# (?=[^\n]{20,}\n)[^\n]*;[^\n]*\nWALLET_WALLET_PWA_POINTS_API_ORIGIN = "operator"$/m
  );
  expect(read('apps/wallet/src/server/wallet-read-proxy.ts')).toContain(
    'process.env.POINTS_API_ORIGIN'
  );

  vi.stubEnv('POINTS_API_ORIGIN', POINTS);
  const upstream = originFetch({
    [`${POINTS}${POINTS_PATH}`]: { status: 200, body: '{"balance":"42"}' },
  });
  const response = await readPoints();
  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledExactlyOnceWith(expect.any(Request));
}

test(
  points_read_answers_503_until_its_origin_is_configured.name,
  points_read_answers_503_until_its_origin_is_configured
);
test(
  points_read_reaches_the_configured_origin_and_no_other.name,
  points_read_reaches_the_configured_origin_and_no_other
);
test(
  points_read_passes_the_answer_of_its_origin_on.name,
  points_read_passes_the_answer_of_its_origin_on
);
test(
  points_origin_and_name_origin_do_not_stand_in_for_each_other.name,
  points_origin_and_name_origin_do_not_stand_in_for_each_other
);
test(
  points_origin_setting_is_named_in_the_files_of_a_release.name,
  points_origin_setting_is_named_in_the_files_of_a_release
);
