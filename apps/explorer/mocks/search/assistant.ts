const address = 'A1'.repeat(20);
const hash = 'BC'.repeat(32);
const bech32 = 'pax1zg69v7ys40x77y352eufp27daufrg4nc0aa6dg';

export const privateSearchTerms = [
  '0x' + address.toLowerCase(), address, '0X' + address, address.slice(1), address + '0',
  address.slice(0, 20) + '\u200b' + address.slice(20),
  '0x' + hash.toLowerCase(), hash, '0X' + hash, hash.slice(1), hash + '0',
  hash.slice(0, 24) + '\u200d' + hash.slice(24),
  'did:layerx:' + hash, 'F'.repeat(32),
  bech32, bech32.toUpperCase(), bech32.slice(0, -1), 'other1' + 'g'.repeat(38),
  'sample.pax', 'sub.SAMPLE.PAX', 'sample.eth', 'group/', 'group/member',
  'sample\u3002pax', 'sample\uff0epax', 'sample\uff61pax', 'sample\u2024pax',
  'sample\u200b.p\u2060ax', 'sample.\ufeffeth', '[xn--test].pax',
];

export const blockQuestion = 'What happened at block 12345678?';
export const shortHexQuestion = 'What does ' + 'F'.repeat(31) + ' mean?';
