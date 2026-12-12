import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { generateMetadata } from './page';

const WALLET = '0x1dae78aa00000000000000000000000000c0b154';
const BRAND = 'incipio';
/** The root layout's title template, read from its source (the layout loads fonts and cannot be imported here). */
const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];
const documentTitle = (title: unknown) => TEMPLATE.replace('%s', String(title));
const occurrences = (text: string, part: string) => text.split(part).length - 1;

afterEach(() => { vi.unstubAllGlobals(); });

async function titleFor(wallet: string): Promise<string> {
  const metadata = await generateMetadata({ params: Promise.resolve({ walletAddress: wallet }) });
  return documentTitle(metadata.title);
}

test('profileTitleNamesTheBrandOnce', async () => {
  expect(TEMPLATE).toBe(`%s | ${BRAND}`);

  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }));
  const byAddress = await titleFor(WALLET);
  expect(byAddress).toBe(`0x1dae78...b154 | ${BRAND}`);
  expect(occurrences(byAddress, BRAND)).toBe(1);

  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: { profile: { wallet: WALLET, displayName: ' Ada ' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const byName = await titleFor(WALLET);
  expect(byName).toBe(`Ada | ${BRAND}`);
  expect(occurrences(byName, BRAND)).toBe(1);

  const malformed = await titleFor('not-a-wallet');
  expect(malformed).toBe(`Profile | ${BRAND}`);
  expect(occurrences(malformed, BRAND)).toBe(1);
});

test('a stalled anonymous portfolio does not hold the page or start a private read', async () => {
  const paths: string[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    paths.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
    return new Promise<Response>(() => {});
  });
  const { default: ProfilePage } = await import('./page');
  const page = await ProfilePage({ params: Promise.resolve({ walletAddress: WALLET }) });
  expect(page).toBeTruthy();
  expect(paths).toContain(`/v3/wallets/${WALLET}/portfolio`);
  expect(paths.some(path => path.includes('/me/'))).toBe(false);
}, 1000);
