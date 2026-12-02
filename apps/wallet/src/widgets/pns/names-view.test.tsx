import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { REGISTRATION_DURATION_1Y } from '@/lib/pns';
import {
  DURATIONS,
  labelOf,
  nameInitials,
  sanitizeQuery,
  WEBSITE_DIGEST,
} from './namesController';
import { cut } from './NamesParts';
import { handPnsQuery, takePnsQuery } from './handoff';

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

test('the search field keeps lowercase letters, digits and hyphens only', () => {
  expect(sanitizeQuery('Ab_c-1 .PAX')).toBe('abc-1pax');
  expect(labelOf('alice.pax')).toBe('alice');
  expect(nameInitials('my-name.pax')).toBe('MY');
});

test('durations are the four registration periods', () => {
  expect(DURATIONS.map((d) => d.label)).toEqual(['1 year', '2 years', '3 years', '5 years']);
  expect(DURATIONS.map((d) => d.seconds / REGISTRATION_DURATION_1Y)).toEqual([1, 2, 3, 5]);
});

test('the website digest is 0x and 64 hexadecimal characters', () => {
  expect(WEBSITE_DIGEST.test(`0x${'a'.repeat(64)}`)).toBe(true);
  expect(WEBSITE_DIGEST.test(`0x${'a'.repeat(63)}`)).toBe(false);
  expect(WEBSITE_DIGEST.test(`${'a'.repeat(66)}`)).toBe(false);
});

test('short forms keep the head and the tail', () => {
  const address = `0x${'1234567890'.repeat(4)}`;
  expect(cut(address, 8, 6)).toBe('0x123456...567890');
  expect(cut('0xabc', 8, 6)).toBe('0xabc');
});

test('the hand-over into the flow is read once', () => {
  handPnsQuery('alice', true);
  expect(takePnsQuery()).toEqual({ query: 'alice', focus: true });
  expect(takePnsQuery()).toBeNull();
});

test('every name transaction takes its signer from the one adapter', () => {
  const adapter = read('approval-adapter.ts');
  expect(adapter).toContain('22.44.223');
  expect(adapter).toContain('useWalletActions().getSigner');
  const views = readdirSync(__dirname).filter(
    (file) => /\.tsx?$/.test(file) && !file.includes('.test.') && file !== 'approval-adapter.ts'
  );
  for (const file of views) {
    const source = read(file);
    expect(source, file).not.toContain('useWalletActions');
    expect(source, file).not.toContain('ConfirmDrawer');
  }
  const controller = read('namesController.ts');
  expect(controller).toContain('const getSigner = useNameSigner();');
  for (const call of ['setPrimaryName(signer', 'renewName(signer', 'transferName(signer', 'setWebsite(signer']) {
    expect(controller).toContain(call);
  }
});

test('the flow registers its pages and the owner label stays', () => {
  const route = read('shell-route.tsx');
  expect(route).toContain("pages: { register: NamesProgressPage, 'name/:label': NameDetailPage }");
  expect(read('NameDetail.tsx')).toContain("label: 'Owner'");
  expect(read('NamesProgress.tsx')).toContain("label: 'Owner'");
  for (const overlay of ['pns-confirm', 'pns-renew', 'pns-website', 'pns-transfer']) {
    expect(read('NamesMain.tsx') + read('NameDetail.tsx') + read('NamesProgress.tsx')).toContain(`'${overlay}'`);
  }
});

test('register and renew show their cost before anything is signed', () => {
  const sheets = read('NamesSheets.tsx');
  expect(sheets).toContain("label: 'Registration cost'");
  expect(sheets).toContain("label: 'Cost'");
  expect(sheets).toContain('getRentPrice(label, REGISTRATION_DURATION_1Y)');
});
