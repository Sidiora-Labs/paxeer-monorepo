// Search accepts partial identifiers. Check their shape even when the checksum or length is wrong.
export function containsSearchIdentifier(question: string): boolean {
  const text = question.normalize('NFKC')
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, '')
    .replace(/[\u00b7\u2022\u2027\u2219\u22c5\u3002]/g, '.');

  // A 32-digit run also catches shortened addresses, bare account IDs and transaction hashes.
  const hex = /[0-9a-f]{32}/i;
  // The explorer accepts a configurable prefix, separator 1 and 38 alphanumerics.
  const bech32 = /1[a-z0-9]{37}/i;
  const domain = /\.[\p{L}\p{M}]/u;
  const cluster = /\S\//;

  return hex.test(text) || bech32.test(text) || domain.test(text) || cluster.test(text);
}
